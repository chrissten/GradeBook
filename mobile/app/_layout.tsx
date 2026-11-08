import { useEffect } from 'react';
import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { setSessionEndedHandler } from '../src/api/client';
import { colors } from '../src/theme';

export default function RootLayout() {
  const router = useRouter();

  // A session that can no longer be renewed (the refresh token was revoked or has
  // expired) returns to sign-in instead of leaving every screen showing an error.
  useEffect(() => {
    setSessionEndedHandler(() => router.replace('/login'));
    return () => setSessionEndedHandler(null);
  }, [router]);

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.cream } }} />
    </SafeAreaProvider>
  );
}
