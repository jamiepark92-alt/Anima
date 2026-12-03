import { DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { LoadingScreen } from '@/components/loading-screen';
import { Colors } from '@/constants/theme';
import { StudioProvider } from '@/state/studio';

const theme = {
  ...DefaultTheme,
  colors: { ...DefaultTheme.colors, background: Colors.background },
};

export default function RootLayout() {
  return (
    <ThemeProvider value={theme}>
      <StudioProvider>
        <StatusBar style="dark" />
        <Stack screenOptions={{ headerShown: false, animation: 'fade' }} />
        <LoadingScreen />
      </StudioProvider>
    </ThemeProvider>
  );
}
