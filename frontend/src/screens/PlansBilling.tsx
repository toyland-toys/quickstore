import React, { useCallback, useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { theme, useThemeMode } from '@/src/theme';
import { api } from '@/src/api/client';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { Screen, ui } from '@/src/components/ui';
import { Text } from '@/src/i18n';
import { notify } from '@/src/utils/alert';

/**
 * The phone app shows which plan a seller is on and how to reach us. It has no
 * prices and no way to pay, and doesn't point to one: Google and Apple want
 * payments inside apps to go through them. Paying is on the website only, in
 * PlansBilling.web.tsx. Please keep it that way.
 */
export default function YourPlan() {
  useThemeMode();
  const router = useRouter();
  const [plan, setPlan] = useState<any>(null);
  useFocusEffect(useCallback(() => {
    api('/me').then((me: any) => setPlan(me.subscription)).catch((e: any) => notify('Could not load your plan', e.message));
  }, []));

  const until = plan?.period_end && new Date(plan.period_end).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <Screen title="Your plan">
      <ScrollView contentContainerStyle={ui.body}>
        {!plan ? <ActivityIndicator color={theme.color.brand} style={{ marginTop: 40 }} /> : (
          <>
            <View testID="your-plan" style={ui.card}>
              <Text style={ui.sub}>Current plan</Text>
              <Text style={{ fontSize: 22, fontWeight: '700', marginTop: 2 }}>{plan.plan_name}</Text>
              {until ? (
                <Text style={[ui.sub, { marginTop: 6 }, !plan.active && { color: theme.color.error, fontWeight: '600' }]}>
                  {plan.active ? `Active until ${until}` : `Ended on ${until}`}
                </Text>
              ) : null}
              <Text style={[ui.sub, { marginTop: 6 }]}>{plan.product_limit ? `Up to ${plan.product_limit} products` : 'Unlimited products'}</Text>
            </View>
            {plan.active ? null : <Text style={[ui.sub, { marginBottom: 14 }]}>Your shop is closed and nothing can be changed, but everything is kept. Contact us to open it again.</Text>}
            <PrimaryButton testID="your-plan-contact" title="Contact us" onPress={() => router.push('/support')} />
          </>
        )}
      </ScrollView>
    </Screen>
  );
}
