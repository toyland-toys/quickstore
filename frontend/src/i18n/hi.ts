/** Hindi for the seller app, keyed by the English on screen. {0}, {1} stand for
 *  a number, amount or name. Anything missing here shows in English. */
export const hi: Record<string, string> = {
  // Tabs and home
  "Home": "होम", "Catalog": "कैटलॉग", "Orders": "ऑर्डर", "Store": "दुकान", "Hello,": "नमस्ते,", "your shop": "आपकी दुकान",
  "Pending orders": "नए ऑर्डर", "Low / out of stock": "कम / खत्म स्टॉक", "Quick actions": "जल्दी करें", "Recent orders": "हाल के ऑर्डर",
  "Add product": "प्रोडक्ट जोड़ें", "Manage groups": "ग्रुप संभालें", "Customize store": "दुकान सजाएँ", "Preview shop": "दुकान देखें",
  "Sales report": "बिक्री रिपोर्ट", "Discount codes": "डिस्काउंट कोड", "Reviews": "रिव्यू", "Visitors": "विज़िटर", "Plans & Billing": "प्लान और बिलिंग",
  "Your free trial ends in {0} day. Tap to upgrade.": "आपका फ्री ट्रायल {0} दिन में खत्म होगा। अपग्रेड करने के लिए टैप करें।",
  "Your free trial ends in {0} days. Tap to upgrade.": "आपका फ्री ट्रायल {0} दिन में खत्म होगा। अपग्रेड करने के लिए टैप करें।",
  "Your free trial has ended — your storefront is offline. Tap to upgrade.": "आपका फ्री ट्रायल खत्म हो गया है और दुकान बंद है। अपग्रेड करने के लिए टैप करें।",
  "No orders yet. Share your shop link to start receiving orders.": "अभी कोई ऑर्डर नहीं। ऑर्डर पाने के लिए अपनी दुकान का लिंक शेयर करें।",
  "New order #{0}": "नया ऑर्डर #{0}",

  // Common
  "All": "सभी", "Any": "कोई भी", "Save": "सेव करें", "Save changes": "बदलाव सेव करें", "Saved": "सेव हो गया", "Save failed": "सेव नहीं हुआ", "Cancel": "रद्द करें",
  "Edit": "बदलें", "Delete": "हटाएँ", "Remove": "हटाएँ", "Add": "जोड़ें", "Done": "हो गया", "Clear": "साफ़ करें", "Apply": "लागू करें", "Filters": "फ़िल्टर",
  "From": "से", "To": "तक", "Min": "कम से कम", "Max": "ज़्यादा से ज़्यादा", "None": "कोई नहीं", "Optional": "वैकल्पिक", "Copied": "कॉपी हो गया", "Download": "डाउनलोड",
  "Try again": "फिर कोशिश करें", "Missing info": "जानकारी अधूरी है", "Limit": "सीमा", "Settings": "सेटिंग", "Name": "नाम", "Never": "कभी नहीं",
  "Could not load": "लोड नहीं हुआ", "Could not save": "सेव नहीं हुआ", "Could not update": "अपडेट नहीं हुआ", "Could not cancel": "रद्द नहीं हुआ", "Could not submit": "भेजा नहीं गया",
  "Could not download": "डाउनलोड नहीं हुआ", "Could not open that": "यह नहीं खुला", "Upload failed": "अपलोड नहीं हुआ", "This cannot be undone.": "इसे वापस नहीं लाया जा सकता।",
  "Check the amounts": "रकम जाँचें", "Use numbers only, such as 50": "केवल संख्या लिखें, जैसे 50", "Check the stock": "स्टॉक जाँचें", "Use a whole number, such as 12": "पूरी संख्या लिखें, जैसे 12",
  "Date range (YYYY-MM-DD)": "तारीख (YYYY-MM-DD)",

  // Catalog
  "Upload many": "एक साथ अपलोड", "Search products": "प्रोडक्ट खोजें", "{0} product": "{0} प्रोडक्ट", "{0} products": "{0} प्रोडक्ट",
  "Your catalog is empty": "आपका कैटलॉग खाली है", "No products match these filters": "इन फ़िल्टर से कोई प्रोडक्ट नहीं मिला",
  "Tap the + button below to add your first product.": "पहला प्रोडक्ट जोड़ने के लिए नीचे + बटन दबाएँ।", "Try adjusting your search or filters.": "खोज या फ़िल्टर बदलकर देखें।",
  "{0} in stock": "स्टॉक में {0}", "Stock quantity (leave empty to not count)": "स्टॉक की संख्या (गिनती नहीं चाहिए तो खाली छोड़ें)", "Stock status": "स्टॉक की स्थिति",
  "Price range ({0})": "कीमत ({0})", "Available": "उपलब्ध", "Limited stock": "कम स्टॉक", "Will be available shortly": "जल्द आ रहा है", "Out of stock": "स्टॉक खत्म",
  "Delete group?": "ग्रुप हटाएँ?", "\"{0}\" will be removed; products inside become ungrouped.": "\"{0}\" हट जाएगा; इसके प्रोडक्ट बिना ग्रुप के रहेंगे।",
  "Product groups": "प्रोडक्ट ग्रुप", "e.g. Wooden Toys": "जैसे लकड़ी के खिलौने", "No groups yet. Create one to organize your catalog.": "अभी कोई ग्रुप नहीं। कैटलॉग को व्यवस्थित करने के लिए एक बनाएँ।",

  // Product form
  "New product": "नया प्रोडक्ट", "Edit product": "प्रोडक्ट बदलें", "Images (up to 5)": "फ़ोटो (5 तक)", "Up to 5 images allowed": "5 तक फ़ोटो जोड़ सकते हैं", "Title": "नाम", "Wooden tractor": "लकड़ी का ट्रैक्टर",
  "Description": "विवरण", "Hand-crafted, eco-paint": "हाथ से बना, सुरक्षित रंग", "Product type": "प्रोडक्ट का प्रकार", "Metal": "धातु", "gold": "सोना", "silver": "चाँदी",
  "Gross weight (g)": "कुल वज़न (ग्राम)", "Net weight (g)": "शुद्ध वज़न (ग्राम)", "Making charges ({0})": "मेकिंग चार्ज ({0})", "Stone charges ({0})": "स्टोन चार्ज ({0})",
  "Price (today's rate: {0}/g)": "कीमत (आज का भाव: {0}/ग्राम)", "Price ({0})": "कीमत ({0})", "Min Quantity": "कम से कम संख्या", "Group": "ग्रुप",
  "Recalculated automatically from Metal Rates every time this product is shown -- never edit it directly.": "यह कीमत धातु के भाव से अपने आप निकलती है, इसे बदलने की ज़रूरत नहीं।",
  "Regular price ({0}, optional)": "पुरानी कीमत ({0}, वैकल्पिक)", "Shown crossed out next to the price above": "ऊपर की कीमत के पास कटी हुई दिखेगी",
  "What the buyer chooses": "खरीदार क्या चुनेगा", "Size": "साइज़", "+ Size": "+ साइज़", "+ Color": "+ रंग", "+ Other": "+ और", "S, M, L": "S, M, L",
  "Separate the values with commas. The price is the same for every choice.": "विकल्पों के बीच कॉमा लगाएँ। हर विकल्प की कीमत एक ही रहेगी।", "Not counted": "गिनती नहीं",
  "Goes down when you accept an order and back up if you cancel it. Counted for the whole product, not for each size or color.": "ऑर्डर स्वीकार करने पर घटता है और रद्द करने पर वापस बढ़ता है। गिनती पूरे प्रोडक्ट की है, हर साइज़ या रंग की अलग नहीं।",
  "GST rate (%)": "GST दर (%)", "HSN code": "HSN कोड", "Delete product?": "प्रोडक्ट हटाएँ?",
  "Please fill title and a valid MOQ": "नाम और सही न्यूनतम संख्या भरें", "Please enter a valid price": "सही कीमत लिखें", "Enter a valid net weight for this jewellery item": "इस गहने का सही शुद्ध वज़न लिखें",

  // Bulk upload
  "Upload many products": "कई प्रोडक्ट अपलोड करें", "1. Fill in the sheet": "1. शीट भरें", "2. Choose your file": "2. फ़ाइल चुनें", "Get the example sheet": "नमूना शीट लें",
  "Open the example in Excel or Google Sheets, put one product on each row, and save it as CSV. Only title and price are required. Up to 1,000 rows.": "नमूना Excel या Google Sheets में खोलें, हर लाइन में एक प्रोडक्ट भरें और CSV में सेव करें। केवल title और price ज़रूरी हैं। 1,000 लाइन तक।",
  "We check it first. Nothing is added until you say so.": "पहले हम इसे जाँचेंगे। आपके कहने तक कुछ नहीं जुड़ेगा।", "Choose CSV file": "CSV फ़ाइल चुनें", "Choose another file": "दूसरी फ़ाइल चुनें",
  "{0} product ready to add": "{0} प्रोडक्ट जोड़ने के लिए तैयार", "{0} products ready to add": "{0} प्रोडक्ट जोड़ने के लिए तैयार", "{0} row has a problem and will be skipped": "{0} लाइन में गड़बड़ी है, वह छोड़ दी जाएगी", "{0} rows have a problem and will be skipped": "{0} लाइनों में गड़बड़ी है, वे छोड़ दी जाएँगी", "and {0} more": "और {0}",
  "Your plan has room for {0} more products.": "आपके प्लान में {0} और प्रोडक्ट की जगह है।", "See plans": "प्लान देखें", "Add {0} product": "{0} प्रोडक्ट जोड़ें", "Add {0} products": "{0} प्रोडक्ट जोड़ें",
  "This adds new products. It doesn't change ones you already have.": "इससे नए प्रोडक्ट जुड़ते हैं। पुराने नहीं बदलते।", "Products added": "प्रोडक्ट जुड़ गए", "{0} product is now in your catalog.": "{0} प्रोडक्ट अब आपके कैटलॉग में है।", "{0} products are now in your catalog.": "{0} प्रोडक्ट अब आपके कैटलॉग में हैं।",
  "Could not upload": "अपलोड नहीं हुआ", "Could not read that file": "वह फ़ाइल नहीं खुली", "That is not a CSV file": "यह CSV फ़ाइल नहीं है",
  "In Excel or Google Sheets, save or download the sheet as CSV, then choose that file.": "Excel या Google Sheets में शीट को CSV के रूप में सेव या डाउनलोड करें, फिर वही फ़ाइल चुनें।",

  // Orders
  "Pending": "नया", "Accepted": "स्वीकार", "Shipped": "भेज दिया", "Delivered": "पहुँच गया", "Cancelled": "रद्द", "{0} order": "{0} ऑर्डर", "{0} orders": "{0} ऑर्डर",
  "Buyer, mobile, order number or product": "खरीदार, मोबाइल, ऑर्डर नंबर या प्रोडक्ट", "No orders match.": "कोई ऑर्डर नहीं मिला।", "No orders here yet.": "यहाँ अभी कोई ऑर्डर नहीं।",
  "Order total ({0})": "ऑर्डर की रकम ({0})", "Payment": "पेमेंट", "Not paid": "पेमेंट बाकी", "Buyer says paid": "खरीदार ने पेमेंट बताया", "Paid": "पेमेंट हो गया",
  "Accept order": "ऑर्डर स्वीकार करें", "Mark shipped": "भेज दिया", "Mark delivered": "पहुँच गया", "Could not update order": "ऑर्डर अपडेट नहीं हुआ", "Order": "ऑर्डर", "Order #{0}": "ऑर्डर #{0}",
  "Note for the buyer (optional)": "खरीदार के लिए नोट (वैकल्पिक)", "Courier name and tracking number": "कूरियर का नाम और ट्रैकिंग नंबर",
  "Cancel this order?": "यह ऑर्डर रद्द करें?", "The buyer will see that it was cancelled. Any stock it used goes back.": "खरीदार को दिखेगा कि ऑर्डर रद्द हुआ। इसका स्टॉक वापस जुड़ जाएगा।",
  "Keep order": "ऑर्डर रखें", "Cancel order": "ऑर्डर रद्द करें", "Reopen order": "ऑर्डर फिर खोलें", "Buyer": "खरीदार", "Call": "कॉल", "Send update": "अपडेट भेजें", "Items": "सामान",
  "Subtotal": "सामान की कीमत", "Discount": "डिस्काउंट", "Delivery": "डिलीवरी", "Total": "कुल", "Mark paid": "पेमेंट मिल गया", "Mark not paid": "पेमेंट नहीं मिला",
  "Check that this payment reached your account before marking it paid.": "पहले अपने खाते में देख लें कि पेमेंट आया है।", "Copy order link": "ऑर्डर लिंक कॉपी करें", "The buyer can follow the order with this link.": "खरीदार इस लिंक से ऑर्डर देख सकता है।",
  "Invoice": "बिल", "History": "इतिहास", "Not delivered yet? Go back to Shipped": "अभी नहीं पहुँचा? वापस 'भेज दिया' करें",
  "We received your order": "आपका ऑर्डर मिल गया", "We accepted your order": "आपका ऑर्डर स्वीकार हो गया", "Your order is on its way": "आपका ऑर्डर रास्ते में है", "Your order was delivered": "आपका ऑर्डर पहुँच गया", "Your order was cancelled": "आपका ऑर्डर रद्द हो गया",

  // Reports
  "Last 7 days": "पिछले 7 दिन", "Last 30 days": "पिछले 30 दिन", "Last 90 days": "पिछले 90 दिन", "Last year": "पिछला साल", "Choose dates": "तारीख चुनें", "Could not load the report": "रिपोर्ट लोड नहीं हुई",
  "From (YYYY-MM-DD)": "से (YYYY-MM-DD)", "To (YYYY-MM-DD)": "तक (YYYY-MM-DD)", "Show report": "रिपोर्ट दिखाएँ", "Sales": "बिक्री", "Accepted, shipped and delivered orders": "स्वीकार, भेजे और पहुँचे ऑर्डर",
  "Average order": "औसत ऑर्डर", "Buyers": "खरीदार", "Shop views": "दुकान कितनी बार देखी गई", "Not paid yet": "पेमेंट बाकी", "Best sellers": "सबसे ज़्यादा बिके", "{0} sold": "{0} बिके", "No sales in these dates.": "इन तारीखों में कोई बिक्री नहीं।",
  "All orders by status": "स्थिति के हिसाब से ऑर्डर", "Download orders for Excel": "Excel के लिए ऑर्डर डाउनलोड करें",

  // Discounts
  "Could not load discounts": "डिस्काउंट लोड नहीं हुए", "Percentage": "प्रतिशत", "Fixed amount": "तय रकम", "Enter how much to take off": "कितनी छूट देनी है, लिखें", "Code buyers type": "खरीदार जो कोड लिखेंगे", "Percent off": "कितने प्रतिशत छूट",
  "Amount off ({0})": "छूट की रकम ({0})", "Smallest order ({0}, optional)": "कम से कम ऑर्डर ({0}, वैकल्पिक)", "How many times it can be used (optional)": "कितनी बार इस्तेमाल हो सकता है (वैकल्पिक)", "Last day (YYYY-MM-DD, optional)": "आखिरी दिन (YYYY-MM-DD, वैकल्पिक)",
  "Save code": "कोड सेव करें", "New code": "नया कोड", "No codes yet.": "अभी कोई कोड नहीं।", "{0}% off": "{0}% छूट", "{0} off": "{0} की छूट", "On orders of {0} or more": "{0} या ज़्यादा के ऑर्डर पर",
  "Used {0} of {1} times": "{1} में से {0} बार इस्तेमाल हुआ", "Used {0} time": "{0} बार इस्तेमाल हुआ", "Used {0} times": "{0} बार इस्तेमाल हुआ", "Last day:": "आखिरी दिन:",
  "Buyers enter a code at checkout. To show a sale price on one product, set its regular price when you edit the product.": "खरीदार ऑर्डर करते समय कोड लिखते हैं। किसी एक प्रोडक्ट पर सेल दिखानी हो तो उसे बदलते समय पुरानी कीमत भरें।",
  "Delete this code?": "यह कोड हटाएँ?", "Buyers can no longer use it. Past orders keep their discount.": "खरीदार इसे आगे इस्तेमाल नहीं कर पाएँगे। पुराने ऑर्डर की छूट बनी रहेगी।",

  // Reviews
  "Product, buyer or words": "प्रोडक्ट, खरीदार या शब्द", "No reviews match.": "कोई रिव्यू नहीं मिला।", "No reviews yet. Buyers can review an order once you mark it delivered.": "अभी कोई रिव्यू नहीं। ऑर्डर पहुँचने के बाद खरीदार रिव्यू दे सकते हैं।",
  "Show in shop": "दुकान में दिखाएँ", "Hide from shop": "दुकान से छिपाएँ", "{0} review": "{0} रिव्यू", "{0} reviews": "{0} रिव्यू",

  // Store settings
  "Store settings": "दुकान की सेटिंग", "Storefront updated successfully.": "दुकान अपडेट हो गई।", "Storefront link copied to clipboard.": "दुकान का लिंक कॉपी हो गया।", "Your public storefront": "आपकी दुकान का लिंक", "Preview buyer view": "खरीदार की तरह देखें",
  "View visitors / leads": "विज़िटर देखें", "Metal rates (Gold / Silver)": "धातु के भाव (सोना / चाँदी)", "Payments, delivery and GST": "पेमेंट, डिलीवरी और GST", "Shop appearance": "दुकान का रूप", "Tagline": "टैगलाइन", "Wholesale toy distributor": "थोक खिलौना विक्रेता",
  "Theme": "थीम", "Light": "हल्की", "Dark": "गहरी", "light": "हल्की", "dark": "गहरी", "Brand color": "ब्रांड का रंग",
  "Used for buttons and prices. Ignored for the header background once a header image is set below.": "बटन और कीमतों में दिखता है। नीचे हेडर फ़ोटो लगाने पर हेडर में यह रंग नहीं दिखेगा।",
  "Header background image (optional)": "हेडर की फ़ोटो (वैकल्पिक)", "Replaces the brand-color header background with this image. Clear it to go back to the color.": "हेडर में रंग की जगह यह फ़ोटो दिखेगी। रंग वापस लाने के लिए फ़ोटो हटाएँ।",
  "Add header image": "हेडर फ़ोटो जोड़ें", "Remove header image": "हेडर फ़ोटो हटाएँ", "Buyer details popup": "खरीदार की जानकारी", "Ask visitors for their name & mobile before they browse.": "दुकान देखने से पहले विज़िटर से नाम और मोबाइल पूछें।",
  "Show popup on landing": "दुकान खुलते ही पूछें", "A modal asks visitors for name + mobile.": "विज़िटर से नाम और मोबाइल पूछा जाएगा।", "Make it mandatory": "ज़रूरी बनाएँ", "Visitors must fill the form to view your catalog.": "बिना भरे कैटलॉग नहीं दिखेगा।",
  "Popup title (optional)": "शीर्षक (वैकल्पिक)", "Popup message (optional)": "संदेश (वैकल्पिक)", "Welcome!": "स्वागत है!", "Please share your name and mobile to view this catalog.": "कैटलॉग देखने के लिए अपना नाम और मोबाइल दें।",
  "Inventory": "स्टॉक", "Hide out-of-stock products": "खत्म हो चुके प्रोडक्ट छिपाएँ", "Buyers won't see them on your storefront at all, instead of seeing them marked unavailable.": "ये प्रोडक्ट दुकान में बिल्कुल नहीं दिखेंगे।",
  "Claim a handle first to see your storefront.": "दुकान देखने के लिए पहले अपना लिंक नाम चुनें।", "MOQ {0}": "कम से कम {0}", "No products in this category yet.": "इस श्रेणी में अभी कोई प्रोडक्ट नहीं।",

  // Payments, delivery, GST
  "Could not load settings": "सेटिंग लोड नहीं हुई", "Your shop is updated.": "आपकी दुकान अपडेट हो गई।", "Get paid by UPI": "UPI से पेमेंट लें",
  "Buyers see a QR code and a pay button for the exact amount after ordering. The money goes straight to you. NowSell takes no share and can't confirm it, so check your bank before marking an order paid.": "ऑर्डर के बाद खरीदार को सही रकम का QR कोड और पेमेंट बटन दिखता है। पैसा सीधे आपके पास आता है। NowSell कोई हिस्सा नहीं लेता और पेमेंट की पुष्टि नहीं कर सकता, इसलिए पहले अपना बैंक खाता देखें।",
  "Your UPI ID": "आपकी UPI ID", "Name on the account": "खाते पर नाम", "Only the account owner can change where payments go.": "पेमेंट कहाँ जाए, यह केवल खाते के मालिक बदल सकते हैं।", "Delivery charge": "डिलीवरी चार्ज",
  "Charge per order ({0})": "हर ऑर्डर पर ({0})", "Free above ({0})": "इससे ऊपर मुफ़्त ({0})", "Invoices and GST": "बिल और GST",
  "Every order you accept gets a numbered invoice. Add your GSTIN to make it a tax invoice. Your prices are treated as already including GST. Ask your accountant to check the first few.": "हर स्वीकार किए ऑर्डर का नंबर वाला बिल बनता है। टैक्स इनवॉइस के लिए अपना GSTIN भरें। आपकी कीमतों में GST शामिल माना जाता है। पहले कुछ बिल अपने अकाउंटेंट को दिखा लें।",
  "GSTIN (optional)": "GSTIN (वैकल्पिक)", "Registered business name (optional)": "रजिस्टर्ड बिज़नेस का नाम (वैकल्पिक)", "Usual GST rate (%)": "आम GST दर (%)", "Invoice prefix": "बिल नंबर की शुरुआत",

  // Settings and company details
  "Your shop": "आपकी दुकान", "Company details": "कंपनी की जानकारी", "Logo, name, contact, address, social links": "लोगो, नाम, संपर्क, पता, सोशल लिंक", "Your UPI ID, delivery charge and invoices": "आपकी UPI ID, डिलीवरी चार्ज और बिल",
  "Product Types": "प्रोडक्ट के प्रकार", "Choose which categories (Clothing, Jewellery, ...) you sell": "आप क्या बेचते हैं, चुनें (कपड़े, गहने, ...)", "Team": "टीम", "Add people, choose what they can do, or remove them": "लोग जोड़ें, उनके अधिकार चुनें या हटाएँ",
  "Your current plan and upgrade options": "आपका प्लान और अपग्रेड", "Custom domain": "अपना डोमेन", "Use your own domain instead of a NowSell handle (Enterprise)": "NowSell लिंक की जगह अपना डोमेन लगाएँ (Enterprise)", "Language": "भाषा", "English or हिन्दी": "English या हिन्दी",
  "Contact support": "मदद लें", "WhatsApp us, or email as a backup": "WhatsApp या ईमेल करें", "Notifications": "सूचनाएँ", "Notes from the NowSell team": "NowSell टीम के संदेश", "Change app PIN": "ऐप का PIN बदलें", "Sign out": "साइन आउट",
  "This changes the app on this device. Your shop, and what you type, stay as they are.": "इससे इस फ़ोन पर ऐप की भाषा बदलेगी। आपकी दुकान और आपका लिखा हुआ वैसा ही रहेगा।",
  "Company details updated.": "कंपनी की जानकारी अपडेट हो गई।", "Logo": "लोगो", "Add logo": "लोगो जोड़ें", "Company name": "कंपनी का नाम", "Currency": "मुद्रा", "Email": "ईमेल", "Phone": "फ़ोन", "Secondary mobile (optional)": "दूसरा मोबाइल (वैकल्पिक)",
  "Landline (optional)": "लैंडलाइन (वैकल्पिक)", "WhatsApp number": "WhatsApp नंबर", "Address": "पता", "Google Maps link (optional)": "Google Maps लिंक (वैकल्पिक)", "About you": "आपके बारे में", "A few lines about your business": "अपने बिज़नेस के बारे में कुछ लाइनें",
  "Social links": "सोशल लिंक", "Facebook page": "Facebook पेज", "Instagram page": "Instagram पेज", "YouTube channel": "YouTube चैनल", "Danger zone": "सावधान", "Delete Account": "खाता हटाएँ", "Delete my account": "मेरा खाता हटाएँ", "Delete your account?": "अपना खाता हटाएँ?",
  "This permanently removes your account, catalog, orders, and visitors. Type your mobile number below first: {0}. This cannot be undone.": "आपका खाता, कैटलॉग, ऑर्डर और विज़िटर हमेशा के लिए हट जाएँगे। पहले नीचे अपना मोबाइल नंबर लिखें: {0}। इसे वापस नहीं लाया जा सकता।",
  "Mobile number does not match": "मोबाइल नंबर मेल नहीं खाता", "Type your exact mobile number in the field below, then try again.": "नीचे अपना सही मोबाइल नंबर लिखें, फिर कोशिश करें।", "Could not delete account": "खाता नहीं हटा", "Type your mobile number ({0}) to confirm": "पक्का करने के लिए अपना मोबाइल नंबर ({0}) लिखें",
  "Could not load product types": "प्रोडक्ट के प्रकार लोड नहीं हुए", "Add Product will now offer these categories.": "प्रोडक्ट जोड़ते समय अब ये श्रेणियाँ दिखेंगी।",
  "Every account can always add plain products. Turn on a category below to also get its own fields (size, color, warranty, and so on) when adding a product of that kind.": "सादे प्रोडक्ट हमेशा जोड़ सकते हैं। नीचे कोई श्रेणी चालू करें तो उसकी अपनी जानकारी (साइज़, रंग, वारंटी आदि) भी भर पाएँगे।",
  "Metal rates": "धातु के भाव", "Could not load rates": "भाव लोड नहीं हुए", "Could not save rates": "भाव सेव नहीं हुए", "Invalid rate": "भाव सही नहीं है", "Enter valid, non-negative rates for both metals.": "दोनों धातुओं का सही भाव लिखें।", "Every jewellery product is now priced off these rates.": "अब हर गहने की कीमत इन भाव से निकलेगी।",
  "Set today's rate per gram. Every jewellery product's displayed price updates immediately, everywhere -- no need to edit products one by one.": "आज का भाव प्रति ग्राम भरें। हर गहने की कीमत तुरंत बदल जाएगी, एक-एक प्रोडक्ट बदलने की ज़रूरत नहीं।",
  "Gold (₹ per gram)": "सोना (₹ प्रति ग्राम)", "Silver (₹ per gram)": "चाँदी (₹ प्रति ग्राम)", "Last updated {0}": "आखिरी बदलाव {0}", "Save rates": "भाव सेव करें",

  // Team
  "Staff": "स्टाफ़", "Manager": "मैनेजर", "Can see and update orders, and change stock. Nothing else.": "ऑर्डर देख और अपडेट कर सकते हैं, और स्टॉक बदल सकते हैं। और कुछ नहीं।",
  "Can run the shop: orders, products, discounts, reports and shop settings. Can't change your UPI ID, plan, team or domain, or delete the account.": "दुकान चला सकते हैं: ऑर्डर, प्रोडक्ट, डिस्काउंट, रिपोर्ट और दुकान की सेटिंग। आपकी UPI ID, प्लान, टीम या डोमेन नहीं बदल सकते, न खाता हटा सकते हैं।",
  "Could not load your team": "टीम लोड नहीं हुई", "Enter the person's name": "उनका नाम लिखें", "Could not create invite": "लिंक नहीं बना", "Remove {0}?": "{0} को हटाएँ?", "They are signed out straight away.": "वे तुरंत साइन आउट हो जाएँगे।",
  "Sign out everyone else?": "बाकी सबको साइन आउट करें?", "Every other phone and browser is signed out, and your whole team is removed. You stay signed in here.": "बाकी सभी फ़ोन और ब्राउज़र साइन आउट हो जाएँगे और पूरी टीम हट जाएगी। आप यहाँ साइन इन रहेंगे।",
  "Sign out everyone": "सबको साइन आउट करें", "Only this device is signed in now.": "अब केवल यही फ़ोन साइन इन है।", "Send this link": "यह लिंक भेजें", "It signs one person in, once. Send it only to them.": "इससे एक व्यक्ति एक बार साइन इन कर सकता है। केवल उन्हें ही भेजें।",
  "Expires in {0} seconds": "{0} सेकंड में खत्म", "Invite link copied to clipboard.": "लिंक कॉपी हो गया।", "Copy link": "लिंक कॉपी करें", "Share via WhatsApp": "WhatsApp पर भेजें", "Share via email": "ईमेल से भेजें", "Add someone": "किसी को जोड़ें",
  "Create invite link": "लिंक बनाएँ", "People with access": "जिनके पास एक्सेस है", "Only you.": "केवल आप।", "Last active:": "आखिरी बार:", "Remove access": "एक्सेस हटाएँ", "Lost a phone, or shared a link earlier?": "फ़ोन खो गया, या पहले कभी लिंक भेजा था?",
  "People you invited before this list existed aren't shown above. Signing everyone out ends their access too.": "जिन्हें पहले लिंक भेजा था, वे ऊपर नहीं दिखते। सबको साइन आउट करने से उनका एक्सेस भी खत्म हो जाएगा।", "Sign out everyone else": "बाकी सबको साइन आउट करें",
  "This link is missing its invite token.": "यह लिंक अधूरा है।", "This link is invalid or has expired.": "यह लिंक गलत है या खत्म हो चुका है।", "Signing you in…": "साइन इन हो रहा है…", "Go to sign in": "साइन इन पर जाएँ",
  "Ask whoever shared this link to generate a new one -- each link works only once, for 5 minutes.": "जिन्होंने लिंक भेजा, उनसे नया लिंक माँगें। हर लिंक 5 मिनट के लिए और एक ही बार चलता है।",

  // Domain
  "Custom Domain": "अपना डोमेन", "Enter the domain you want to map, e.g. www.zeetoys.com": "अपना डोमेन लिखें, जैसे www.zeetoys.com", "Could not submit request": "अनुरोध नहीं भेजा गया", "Cancel this request?": "यह अनुरोध रद्द करें?",
  "This withdraws your request for {0}.": "{0} का अनुरोध वापस हो जाएगा।", "Cancel request": "अनुरोध रद्द करें", "Enterprise feature": "Enterprise सुविधा",
  "Mapping your own domain (e.g. www.zeetoys.com) instead of a NowSell handle is available on the Enterprise plan.": "NowSell लिंक की जगह अपना डोमेन (जैसे www.zeetoys.com) Enterprise प्लान में मिलता है।", "View Plans & Billing": "प्लान और बिलिंग देखें",
  "We'll review this and set it up manually -- this can take a day or two.": "हम इसे देखकर चालू करेंगे। एक-दो दिन लग सकते हैं।", "Your domain is mapped. Contact support if it stops working.": "आपका डोमेन चालू है। बंद हो जाए तो हमसे संपर्क करें।", "Note from support: {0}": "सपोर्ट का संदेश: {0}", "Cancelling…": "रद्द हो रहा है…",
  "Request a domain": "डोमेन का अनुरोध", "Enter the domain you own and want to use for your storefront. We'll be in touch with the DNS records to add at your domain provider.": "वह डोमेन लिखें जो आपका है और दुकान के लिए चाहिए। हम आपको DNS रिकॉर्ड भेजेंगे।", "Domain": "डोमेन", "Note (optional)": "नोट (वैकल्पिक)", "Anything we should know": "कुछ और बताना हो तो", "Submit request": "अनुरोध भेजें",

  // Sign-up and PIN
  "Welcome to NowSell": "NowSell में स्वागत है", "Run your wholesale toy shop from your phone.": "अपने फ़ोन से थोक दुकान चलाएँ।", "Mobile number": "मोबाइल नंबर", "We'll send a 6-digit OTP to verify your number.": "नंबर की पुष्टि के लिए हम 6 अंकों का OTP भेजेंगे।", "Send OTP": "OTP भेजें", "Enter a valid mobile number": "सही मोबाइल नंबर लिखें",
  "Verify your number": "नंबर की पुष्टि करें", "Code sent to {0}": "{0} पर कोड भेजा गया", "DEV MODE — use code {0}": "टेस्ट मोड: कोड {0} लिखें", "6-digit code": "6 अंकों का कोड", "Enter the 6-digit code": "6 अंकों का कोड लिखें", "Verify & continue": "आगे बढ़ें", "Verification failed": "पुष्टि नहीं हुई", "Server error. Please try again in a moment.": "सर्वर में दिक्कत है। थोड़ी देर में फिर कोशिश करें।",
  "Claim your shop handle": "दुकान का लिंक नाम चुनें", "This becomes your public storefront URL.": "यही आपकी दुकान का लिंक बनेगा।", "Handle": "लिंक नाम", "Taken": "पहले से लिया हुआ", "Claim handle": "यह नाम लें",
  "Set a 4-digit PIN": "4 अंकों का PIN बनाएँ", "Confirm your PIN": "PIN दोबारा लिखें", "Save PIN & continue": "PIN सेव करके आगे बढ़ें", "PINs do not match. Try again.": "PIN मेल नहीं खाए। फिर कोशिश करें।", "Change PIN": "PIN बदलें", "Set a new 4-digit PIN": "नया 4 अंकों का PIN बनाएँ", "Confirm your new PIN": "नया PIN दोबारा लिखें",
  "You'll use this PIN to quickly open the app.": "इस PIN से ऐप जल्दी खुलेगा।", "Save new PIN": "नया PIN सेव करें", "Enter your PIN": "अपना PIN लिखें", "Sign in with a different number": "दूसरे नंबर से साइन इन करें", "Wrong PIN": "PIN गलत है",

  // Notifications, visitors, support
  "Could not load notifications": "सूचनाएँ लोड नहीं हुईं", "Nothing here yet.": "अभी यहाँ कुछ नहीं।", "Critical": "ज़रूरी", "Dismiss from top banner": "ऊपर से हटाएँ",
  "Your free trial ends on {0}. Renew from Plans & Billing to keep your shop open.": "आपका फ्री ट्रायल {0} को खत्म होगा। दुकान चालू रखने के लिए प्लान और बिलिंग से रिन्यू करें।", "Your {0} plan ends on {1}. Renew from Plans & Billing to keep your shop open.": "आपका {0} प्लान {1} को खत्म होगा। दुकान चालू रखने के लिए प्लान और बिलिंग से रिन्यू करें।",
  "Your free trial ended on {0} and your shop is offline. Renew from Plans & Billing to open it again.": "आपका फ्री ट्रायल {0} को खत्म हो गया और दुकान बंद है। फिर खोलने के लिए प्लान और बिलिंग से रिन्यू करें।", "Your {0} plan ended on {1} and your shop is offline. Renew from Plans & Billing to open it again.": "आपका {0} प्लान {1} को खत्म हो गया और दुकान बंद है। फिर खोलने के लिए प्लान और बिलिंग से रिन्यू करें।",
  "Total visitors": "कुल विज़िटर", "With contact info": "नंबर वाले", "No visitors yet": "अभी कोई विज़िटर नहीं", "Enable the buyer popup in Store → Buyer details popup. Names and mobiles will appear here.": "दुकान → खरीदार की जानकारी चालू करें। नाम और मोबाइल यहाँ दिखेंगे।", "Anonymous": "बिना नाम", "No mobile shared": "मोबाइल नहीं दिया",
  "Contact Support": "मदद लें", "Could not load support info": "संपर्क की जानकारी लोड नहीं हुई", "Could not open WhatsApp": "WhatsApp नहीं खुला", "Make sure WhatsApp is installed, or email us instead.": "देखें कि WhatsApp इंस्टॉल है, या हमें ईमेल करें।", "Could not open email app": "ईमेल ऐप नहीं खुला", "You can reach us directly at {0}.": "आप हमें सीधे {0} पर लिख सकते हैं।",
  "Have a question or an issue with your account? Reach out and we'll help.": "कोई सवाल या दिक्कत है? हमें बताएँ, हम मदद करेंगे।", "Chat on WhatsApp": "WhatsApp पर बात करें", "Fastest way to reach us -- opens with your details prefilled": "सबसे तेज़ तरीका। आपकी जानकारी पहले से भरी होगी", "Email us": "ईमेल करें", "Support contact details haven't been set up yet.": "संपर्क की जानकारी अभी नहीं डाली गई है।",

  // Plans and payment
  "Could not load UPI details": "UPI की जानकारी लोड नहीं हुई", "Enter the UPI transaction reference (UTR) from your payment app": "अपने पेमेंट ऐप से UPI रेफ़रेंस (UTR) लिखें", "Pay via UPI": "UPI से पेमेंट", "Submitted for review": "जाँच के लिए भेज दिया",
  "We'll verify your payment and activate your plan shortly. You can check back on Plans & Billing.": "हम पेमेंट जाँचकर जल्द आपका प्लान चालू करेंगे। प्लान और बिलिंग में देख सकते हैं।", "Back to Plans & Billing": "प्लान और बिलिंग पर वापस", "Amount to pay": "कुल पेमेंट", "Coupon {0} applied": "कूपन {0} लग गया", "Pay to": "किसे देना है",
  "Scan with any UPI app": "किसी भी UPI ऐप से स्कैन करें", "Open UPI app to pay": "पेमेंट के लिए UPI ऐप खोलें", "Coupon code (optional)": "कूपन कोड (वैकल्पिक)", "After paying": "पेमेंट के बाद",
  "Enter the UPI transaction reference (UTR) number shown in your payment app, so we can match it to your payment. You can also attach a screenshot.": "पेमेंट ऐप में दिखा UPI रेफ़रेंस (UTR) नंबर लिखें, ताकि हम आपका पेमेंट पहचान सकें। स्क्रीनशॉट भी लगा सकते हैं।", "UPI transaction reference (UTR)": "UPI रेफ़रेंस (UTR)", "Screenshot attached": "स्क्रीनशॉट लग गया", "Attach payment screenshot (optional)": "पेमेंट का स्क्रीनशॉट लगाएँ (वैकल्पिक)", "Submit for verification": "जाँच के लिए भेजें",
  "Could not switch plan": "प्लान नहीं बदला", "Could not open checkout": "पेमेंट पेज नहीं खुला", "Could not start checkout": "पेमेंट शुरू नहीं हुआ", "Try again in a browser.": "ब्राउज़र में फिर कोशिश करें।", "Current plan": "मौजूदा प्लान", "{0} day left in your free trial": "फ्री ट्रायल में {0} दिन बाकी", "{0} days left in your free trial": "फ्री ट्रायल में {0} दिन बाकी",
  "Your free trial has ended — your store is offline until you upgrade": "आपका फ्री ट्रायल खत्म हो गया है। अपग्रेड करने तक दुकान बंद है", "Up to {0} products": "{0} तक प्रोडक्ट", "Unlimited products": "जितने चाहें प्रोडक्ट", "Paid until": "यहाँ तक पेमेंट हुआ है:", "Ended on": "खत्म हुआ:", "— your store is offline until you renew": "रिन्यू करने तक दुकान बंद है", "Have a coupon code?": "कूपन कोड है?",
  "Current": "मौजूदा", "Free for {0} days": "{0} दिन मुफ़्त", "/month": "/महीना", "Billed annually at ₹{0}/year": "₹{0} सालाना, एक साथ", "Renew for 1 year. Any time you have left is kept.": "1 साल के लिए रिन्यू करें। बचा हुआ समय जुड़ा रहेगा।", "Get 1 year of this plan, starting today": "आज से इस प्लान का 1 साल", "Renew with UPI": "UPI से रिन्यू करें", "Pay with UPI": "UPI से पेमेंट करें", "Renew by card": "कार्ड से रिन्यू करें", "Pay by card": "कार्ड से पेमेंट करें", "Contact us to renew": "रिन्यू के लिए संपर्क करें", "Contact us to upgrade": "अपग्रेड के लिए संपर्क करें",

  // Messages from the server
  "Only the account owner can do this.": "यह केवल खाते के मालिक कर सकते हैं।", "Your access covers orders and stock only. Ask the account owner to do this.": "आप केवल ऑर्डर और स्टॉक देख सकते हैं। इसके लिए खाते के मालिक से कहें।",
  "Someone else just updated this order. Refresh to see it.": "किसी और ने अभी यह ऑर्डर बदला है। फिर से खोलकर देखें।", "You have {0} of {1} in stock and this order needs {2}. Update the stock or cancel the order.": "{1} के {0} स्टॉक में हैं और इस ऑर्डर को {2} चाहिए। स्टॉक बदलें या ऑर्डर रद्द करें।",
  "Your plan has expired. Upgrade from Plans & Billing to keep selling.": "आपका प्लान खत्म हो गया है। बेचते रहने के लिए प्लान और बिलिंग से अपग्रेड करें।", "Visitor analytics is available on the Business and Enterprise plans. Upgrade from Plans & Billing to see who's visiting your store.": "विज़िटर की जानकारी Business और Enterprise प्लान में मिलती है।",
  "Enter a valid UPI ID, such as yourshop@okhdfcbank": "सही UPI ID लिखें, जैसे yourshop@okhdfcbank", "That GSTIN isn't valid. It has 15 characters, such as 23ABCDE1234F1Z5": "GSTIN सही नहीं है। इसमें 15 अक्षर होते हैं, जैसे 23ABCDE1234F1Z5", "You already have a code called {0}": "{0} नाम का कोड पहले से है",
};
