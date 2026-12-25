import React, { createContext, useContext } from 'react';
import { Text as RNText, TextProps } from 'react-native';
import { theme, useThemeMode } from '@/src/theme';

const Inside = createContext(false);

/** Text in the current mode's colour. React Native's own default is black, which
 *  disappears in dark mode. Text inside text keeps the outer one's colour. */
export function AppText({ style, children, ...rest }: TextProps) {
  useThemeMode();
  const inside = useContext(Inside);
  const plain = React.Children.toArray(children).every(c => typeof c === 'string' || typeof c === 'number');
  return (
    <RNText {...rest} style={inside ? style : [{ color: theme.color.onSurface }, style]}>
      {plain ? children : <Inside.Provider value>{children}</Inside.Provider>}
    </RNText>
  );
}
