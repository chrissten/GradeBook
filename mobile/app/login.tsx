import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { DEFAULT_SERVER_URL, clearSession, getServerUrl, signIn } from '../src/api/client';
import { colors, radius } from '../src/theme';

export default function Login() {
  const router = useRouter();
  const [server, setServer] = useState(DEFAULT_SERVER_URL);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showServer, setShowServer] = useState(false);

  useEffect(() => {
    getServerUrl().then(setServer);
  }, []);

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const user = await signIn(server, username, password);
      if (user.role !== 'TEACHER' && user.role !== 'ADMIN') {
        await clearSession();
        setError('This app is for teachers. Parents and students can sign in on the website.');
        return;
      }
      if (user.mustChangePassword) {
        await clearSession();
        setError('Choose your own password on the website first, then come back and sign in here.');
        return;
      }
      router.replace('/classes');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not sign in');
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.navy }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <Image source={require('../assets/icon.png')} style={styles.logo} />
        <Text style={styles.title}>GradeBook</Text>
        <Text style={styles.sub}>Daily class participation</Text>

        <View style={styles.card}>
          {error && <Text style={styles.error}>{error}</Text>}

          <Text style={styles.label}>Login ID</Text>
          <TextInput
            style={styles.input}
            value={username}
            onChangeText={setUsername}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username"
            textContentType="username"
            returnKeyType="next"
          />

          <Text style={styles.label}>Password</Text>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            autoComplete="current-password"
            textContentType="password"
            returnKeyType="go"
            onSubmitEditing={submit}
          />

          {showServer && (
            <>
              <Text style={styles.label}>Server</Text>
              <TextInput
                style={styles.input}
                value={server}
                onChangeText={setServer}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
              />
            </>
          )}

          <Pressable
            style={[styles.button, (busy || !username || !password) && { opacity: 0.6 }]}
            disabled={busy || !username || !password}
            onPress={submit}
          >
            {busy ? <ActivityIndicator color={colors.cream} /> : <Text style={styles.buttonText}>Sign in</Text>}
          </Pressable>

          {!showServer && (
            <Pressable onPress={() => setShowServer(true)} style={{ marginTop: 14 }}>
              <Text style={styles.link}>Use a different server</Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  logo: { width: 96, height: 96, borderRadius: 22, marginBottom: 12 },
  title: { color: colors.cream, fontSize: 28, fontWeight: '700' },
  sub: { color: colors.textLight, marginBottom: 24, marginTop: 2 },
  card: { width: '100%', maxWidth: 420, backgroundColor: colors.white, borderRadius: radius + 4, padding: 20 },
  label: { color: colors.textMid, fontSize: 13, fontWeight: '600', marginBottom: 4, marginTop: 12 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.white,
  },
  button: {
    marginTop: 20,
    backgroundColor: colors.navy,
    borderRadius: radius,
    paddingVertical: 14,
    alignItems: 'center',
  },
  buttonText: { color: colors.cream, fontSize: 16, fontWeight: '700' },
  error: {
    color: colors.missing,
    backgroundColor: '#fdecec',
    padding: 10,
    borderRadius: radius,
    marginBottom: 4,
  },
  link: { color: colors.navyLight, textAlign: 'center', textDecorationLine: 'underline' },
});
