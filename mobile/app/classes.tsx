import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getUser, listClasses, signOut } from '../src/api/client';
import type { ClassSummary, User } from '../src/api/types';
import { colors, radius } from '../src/theme';

export default function Classes() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [user, setUser] = useState<User | null>(null);
  const [classes, setClasses] = useState<ClassSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setClasses((await listClasses()).classes);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load your classes');
    }
  }, []);

  useEffect(() => {
    getUser().then(setUser);
    load();
  }, [load]);

  function confirmSignOut() {
    Alert.alert('Sign out?', 'You will need your login ID and password to come back.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          await signOut();
          router.replace('/login');
        },
      },
    ]);
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.cream }}>
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <View style={{ flex: 1 }}>
          <Text style={styles.hello}>{user ? `Hello, ${user.firstName}` : 'Your classes'}</Text>
          <Text style={styles.sub}>Pick a class to take participation</Text>
        </View>
        <Pressable onPress={() => router.push('/remarks')} style={styles.headerButton}>
          <Text style={styles.headerButtonText}>Remarks</Text>
        </Pressable>
        <Pressable onPress={confirmSignOut} style={styles.headerButton}>
          <Text style={styles.headerButtonText}>Sign out</Text>
        </Pressable>
      </View>

      {classes === null && !error ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.navy} size="large" />
        </View>
      ) : (
        <FlatList
          data={classes ?? []}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24, gap: 10 }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                await load();
                setRefreshing(false);
              }}
            />
          }
          ListHeaderComponent={error ? <Text style={styles.error}>{error}</Text> : null}
          ListEmptyComponent={
            error ? null : (
              <Text style={styles.empty}>
                You aren't on any classes yet. An administrator adds teachers to a class on the website.
              </Text>
            )
          }
          renderItem={({ item }) => (
            <Pressable
              style={[styles.card, !item.ready && { opacity: 0.85 }]}
              onPress={() =>
                item.ready
                  ? router.push(`/class/${item.id}`)
                  : Alert.alert(item.name, item.issue ?? 'This class is not set up for participation yet.')
              }
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle}>{item.name}</Text>
                <Text style={styles.cardSub}>
                  {item.studentCount} {item.studentCount === 1 ? 'student' : 'students'}
                  {item.room ? ` · ${item.room}` : ''}
                </Text>
                {!item.ready && <Text style={styles.notReady}>Needs setting up — tap to see why</Text>}
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    backgroundColor: colors.navy,
    paddingHorizontal: 16,
    paddingBottom: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  hello: { color: colors.cream, fontSize: 20, fontWeight: '700' },
  sub: { color: colors.textLight, fontSize: 13, marginTop: 2 },
  headerButton: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: radius, backgroundColor: colors.navyMid },
  headerButtonText: { color: colors.cream, fontSize: 13, fontWeight: '600' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius + 2,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
  },
  cardTitle: { fontSize: 18, fontWeight: '700', color: colors.navy },
  cardSub: { color: colors.textMid, marginTop: 2 },
  notReady: { color: colors.absent, marginTop: 6, fontSize: 13, fontWeight: '600' },
  chevron: { fontSize: 28, color: colors.textLight, marginLeft: 8 },
  error: { color: colors.missing, backgroundColor: '#fdecec', padding: 12, borderRadius: radius, marginBottom: 10 },
  empty: { color: colors.textMid, textAlign: 'center', marginTop: 40, paddingHorizontal: 24, lineHeight: 22 },
});
