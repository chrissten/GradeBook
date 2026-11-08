import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useRouter } from 'expo-router';
import { hasSession } from '../src/api/client';
import { colors } from '../src/theme';

/// The front door: a phone that already holds a session goes straight to its
/// classes; anything else goes to sign-in.
export default function Index() {
  const router = useRouter();

  useEffect(() => {
    hasSession().then((signedIn) => router.replace(signedIn ? '/classes' : '/login'));
  }, [router]);

  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.navy }}>
      <ActivityIndicator color={colors.cream} size="large" />
    </View>
  );
}
