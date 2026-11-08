import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { addRemark, deleteRemark, listRemarks, renameRemark } from '../src/api/client';
import type { Remark } from '../src/api/types';
import { colors, radius } from '../src/theme';

/// The teacher's own one-tap remarks: reword, remove, add. Changes apply to future
/// remarks only; marks that already carry the text keep it.
export default function Remarks() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [remarks, setRemarks] = useState<Remark[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [adding, setAdding] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setRemarks((await listRemarks()).comments);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load your remarks');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That did not work');
    } finally {
      setBusy(false);
    }
  }

  function confirmDelete(remark: Remark) {
    Alert.alert('Remove this remark?', `“${remark.text}”\n\nMarks that already carry it keep it.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => run(() => deleteRemark(remark.id)) },
    ]);
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.cream }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => router.back()} hitSlop={12} style={{ paddingRight: 10 }}>
          <Text style={styles.back}>‹</Text>
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Your remarks</Text>
          <Text style={styles.sub}>One-tap comments on a student&rsquo;s day</Text>
        </View>
      </View>

      {error && <Text style={styles.error}>{error}</Text>}

      {remarks === null && !error ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.navy} size="large" />
        </View>
      ) : (
        <FlatList
          data={remarks ?? []}
          keyExtractor={(r) => r.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 12, paddingBottom: insets.bottom + 24, gap: 8 }}
          renderItem={({ item }) =>
            editing === item.id ? (
              <View style={styles.row}>
                <TextInput
                  style={styles.input}
                  value={draft}
                  onChangeText={setDraft}
                  autoFocus
                  maxLength={300}
                />
                <Pressable
                  disabled={busy || !draft.trim()}
                  onPress={async () => {
                    await run(() => renameRemark(item.id, draft.trim()));
                    setEditing(null);
                  }}
                  style={[styles.save, (busy || !draft.trim()) && { opacity: 0.45 }]}
                >
                  <Text style={styles.saveText}>Save</Text>
                </Pressable>
                <Pressable onPress={() => setEditing(null)} hitSlop={8}>
                  <Text style={styles.cancel}>Cancel</Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.row}>
                <Pressable
                  style={{ flex: 1 }}
                  onPress={() => {
                    setEditing(item.id);
                    setDraft(item.text);
                  }}
                >
                  <Text style={styles.text}>{item.text}</Text>
                </Pressable>
                <Pressable onPress={() => confirmDelete(item)} hitSlop={8}>
                  <Text style={styles.remove}>Remove</Text>
                </Pressable>
              </View>
            )
          }
          ListFooterComponent={
            <View style={[styles.row, { marginTop: 8 }]}>
              <TextInput
                style={styles.input}
                value={adding}
                onChangeText={setAdding}
                placeholder="Add a remark…"
                placeholderTextColor={colors.textLight}
                maxLength={300}
              />
              <Pressable
                disabled={busy || !adding.trim()}
                onPress={async () => {
                  const text = adding.trim();
                  await run(() => addRemark(text));
                  setAdding('');
                }}
                style={[styles.save, (busy || !adding.trim()) && { opacity: 0.45 }]}
              >
                <Text style={styles.saveText}>Add</Text>
              </Pressable>
            </View>
          }
        />
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  header: { backgroundColor: colors.navy, paddingHorizontal: 12, paddingBottom: 12, flexDirection: 'row', alignItems: 'center' },
  back: { color: colors.cream, fontSize: 34, lineHeight: 34 },
  title: { color: colors.cream, fontSize: 20, fontWeight: '700' },
  sub: { color: colors.textLight, fontSize: 13 },
  error: { color: colors.missing, backgroundColor: '#fdecec', padding: 10 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.white, borderRadius: radius, borderWidth: 1, borderColor: colors.border, padding: 12 },
  text: { fontSize: 16, color: colors.text },
  input: { flex: 1, fontSize: 16, color: colors.text, padding: 0 },
  remove: { color: colors.missing, fontWeight: '600' },
  cancel: { color: colors.textMid, fontWeight: '600' },
  save: { backgroundColor: colors.navy, borderRadius: radius, paddingHorizontal: 14, paddingVertical: 8 },
  saveText: { color: colors.cream, fontWeight: '700' },
});
