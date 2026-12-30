"""PayPal for plan payments, over its REST API (Orders v2).

The seller approves the payment on PayPal's own page and we then take it
("capture"). Nothing is charged before that, and a plan is granted only after
PayPal itself says the money arrived, in the amount and currency we asked for.
No webhook is needed: the return page and the billing screen both check.
"""

from typing import Any, Dict

import httpx

LIVE, SANDBOX = "https://api-m.paypal.com", "https://api-m.sandbox.paypal.com"


class PayPalError(Exception):
    """A message that can be shown to whoever set PayPal up."""


class PayPal:
    def __init__(self, client_id: str, secret: str, sandbox: bool = False):
        self.auth, self.base = (client_id, secret), SANDBOX if sandbox else LIVE

    async def _call(self, method: str, path: str, *, body: Any = None, request_id: str = "") -> httpx.Response:
        try:
            async with httpx.AsyncClient(base_url=self.base, timeout=20) as http:
                r = await http.post("/v1/oauth2/token", auth=self.auth, data={"grant_type": "client_credentials"})
                if r.status_code in (400, 401):
                    raise PayPalError("PayPal refused these keys. Check that both are from the same app, and live or test as chosen.")
                r.raise_for_status()
                headers = {"Authorization": f"Bearer {r.json()['access_token']}"}
                if request_id:  # PayPal answers a repeat of the same request without doing it twice
                    headers["PayPal-Request-Id"] = request_id
                return r if not path else await http.request(method, path, json=body, headers=headers)
        except httpx.HTTPError as exc:
            raise PayPalError("PayPal isn't answering. Try again in a few minutes.") from exc

    async def check_keys(self) -> None:
        await self._call("POST", "")

    async def create(self, *, ref: str, amount: float, name: str, return_url: str, cancel_url: str) -> Dict[str, str]:
        """Returns {id, url}: PayPal's order and the page where the seller approves it."""
        r = await self._call("POST", "/v2/checkout/orders", request_id=f"create-{ref}", body={
            "intent": "CAPTURE",
            "purchase_units": [{
                "custom_id": ref, "description": name[:127], "amount": {"currency_code": "USD", "value": f"{amount:.2f}"},
            }],
            "payment_source": {"paypal": {"experience_context": {
                "brand_name": "NowSell", "shipping_preference": "NO_SHIPPING", "user_action": "PAY_NOW",
                "return_url": return_url, "cancel_url": cancel_url,
            }}},
        })
        if r.status_code not in (200, 201):
            raise PayPalError("PayPal couldn't start this payment. Try again, or contact us.")
        order = r.json()
        url = next((link["href"] for link in order["links"] if link["rel"] in ("payer-action", "approve")), None)
        if not url:
            raise PayPalError("PayPal couldn't start this payment. Try again, or contact us.")
        return {"id": order["id"], "url": url}

    async def get(self, order_id: str) -> Dict[str, Any]:
        r = await self._call("GET", f"/v2/checkout/orders/{order_id}")
        if r.status_code == 404:  # never approved, and PayPal has dropped it
            return {"status": "VOIDED"}
        if r.status_code != 200:
            raise PayPalError("PayPal isn't answering. Try again in a few minutes.")
        return r.json()

    async def capture(self, order_id: str) -> Dict[str, Any]:
        # The reply says little when it was already captured or was declined, so read the order again.
        await self._call("POST", f"/v2/checkout/orders/{order_id}/capture", body={}, request_id=f"capture-{order_id}")
        return await self.get(order_id)
