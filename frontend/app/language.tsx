import React from 'react';
import { Pressable, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '@/src/theme';
import { Screen, ui } from '@/src/components/ui';
import { LANGUAGES, Text, setLanguage, useLanguage } from '@/src/i18n';

export default function LanguageScreen() {
  const current = useLanguage();
  return (
    <Screen title="Language">
      <ScrollView contentContainerStyle={ui.body}>
        {LANGUAGES.map(l => (
          <Pressable key={l.code} testID={`language-${l.code}`} accessibilityRole="radio" accessibilityState={{ checked: current === l.code }} style={[ui.card, ui.row, { padding: 18 }]} onPress={() => setLanguage(l.code)}>
            <Text raw style={ui.cardTitle}>{l.name}</Text>
            {current === l.code ? <Ionicons name="checkmark-circle" size={22} color={theme.color.brand} /> : null}
          </Pressable>
        ))}
        <Text style={ui.sub}>This changes the app on this device. Your shop, and what you type, stay as they are.</Text>
      </ScrollView>
    </Screen>
  );
}
