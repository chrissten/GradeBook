import { memo, useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fillUnmarked, loadDay, saveMark, type MarkChange } from '../../src/api/client';
import type { DayView, Level, Remark, StudentRow } from '../../src/api/types';
import { prettyDay, shiftDay, today } from '../../src/dates';
import { colors, levelColors, radius } from '../../src/theme';

/// The whole point of the app: open a class, tap how each student did today.
export default function ClassScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [date, setDate] = useState(today());
  const [view, setView] = useState<DayView | null>(null);
  const [rows, setRows] = useState<StudentRow[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [remarkFor, setRemarkFor] = useState<string | null>(null);

  // The newest request wins: flipping quickly between days must not let a slow
  // answer for yesterday overwrite today.
  const loadSeq = useRef(0);
  // Per student, so an older save finishing late cannot undo a newer tap.
  const saveSeq = useRef<Record<string, number>>({});
  const rowsRef = useRef<StudentRow[]>([]);
  rowsRef.current = rows;

  const load = useCallback(
    async (day: string) => {
      const seq = ++loadSeq.current;
      try {
        const next = await loadDay(id, day);
        if (seq !== loadSeq.current) return;
        setView(next);
        setRows(next.students);
        setLoadError(null);
      } catch (caught) {
        if (seq !== loadSeq.current) return;
        setLoadError(caught instanceof Error ? caught.message : 'Could not load this class');
      }
    },
    [id],
  );

  // Reloads on coming back from the remarks screen too, so a new remark is there at once.
  useFocusEffect(
    useCallback(() => {
      load(date);
    }, [load, date]),
  );

  function changeDay(by: number) {
    const next = shiftDay(date, by);
    setView(null);
    setRows([]);
    setNotice(null);
    setDate(next);
  }

  const change = useCallback(
    (studentId: string, patch: MarkChange) => {
      const before = rowsRef.current.find((r) => r.studentId === studentId);
      if (!before) return;

      const optimistic: StudentRow = { ...before };
      if (patch.absent === true) {
        optimistic.absent = true;
        optimistic.points = null;
      } else {
        if (patch.points !== undefined) {
          optimistic.points = patch.points;
          optimistic.absent = false;
        }
        if (patch.absent === false) optimistic.absent = false;
      }
      if (patch.comment !== undefined) optimistic.comment = patch.comment;

      setRows((current) => current.map((r) => (r.studentId === studentId ? optimistic : r)));
      setNotice(null);
      setSaving((n) => n + 1);

      const seq = (saveSeq.current[studentId] = (saveSeq.current[studentId] ?? 0) + 1);
      saveMark(id, date, studentId, patch)
        .then((saved) => {
          if (saveSeq.current[studentId] !== seq) return;
          setRows((current) => current.map((r) => (r.studentId === studentId ? saved : r)));
        })
        .catch((caught) => {
          if (saveSeq.current[studentId] !== seq) return;
          setRows((current) => current.map((r) => (r.studentId === studentId ? before : r)));
          setNotice(
            `${before.name}: not saved. ${caught instanceof Error ? caught.message : 'Try again.'}`,
          );
        })
        .finally(() => setSaving((n) => n - 1));
    },
    [id, date],
  );

  const onLevel = useCallback(
    (studentId: string, points: number) => {
      const row = rowsRef.current.find((r) => r.studentId === studentId);
      // Tapping the level a student already has takes it back off.
      change(studentId, { points: row && row.points === points && !row.absent ? null : points });
    },
    [change],
  );

  const onAbsent = useCallback(
    (studentId: string) => {
      const row = rowsRef.current.find((r) => r.studentId === studentId);
      change(studentId, row?.absent ? { absent: false, points: null } : { absent: true });
    },
    [change],
  );

  const onRemark = useCallback((studentId: string) => setRemarkFor(studentId), []);

  const marked = rows.filter((r) => r.points !== null || r.absent).length;
  const unmarked = rows.length - marked;
  const good = view?.levels.find((l) => l.points === 3);

  async function fill() {
    if (!good) return;
    setNotice(null);
    setSaving((n) => n + 1);
    try {
      await fillUnmarked(id, date, good.points);
      await load(date);
    } catch (caught) {
      setNotice(caught instanceof Error ? caught.message : 'Could not fill the class');
    } finally {
      setSaving((n) => n - 1);
    }
  }

  const remarkRow = rows.find((r) => r.studentId === remarkFor) ?? null;

  return (
    <View style={{ flex: 1, backgroundColor: colors.cream }}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <View style={styles.titleRow}>
          <Pressable onPress={() => router.back()} hitSlop={12} style={styles.back}>
            <Text style={styles.backText}>‹</Text>
          </Pressable>
          <Text style={styles.title} numberOfLines={1}>
            {view?.className ?? 'Participation'}
          </Text>
          <Text style={styles.saving}>{saving > 0 ? 'Saving…' : view ? 'Saved' : ''}</Text>
        </View>

        <View style={styles.dateRow}>
          <Pressable onPress={() => changeDay(-1)} style={styles.dateButton} hitSlop={8}>
            <Text style={styles.dateButtonText}>‹</Text>
          </Pressable>
          <Pressable onPress={() => date !== today() && (setView(null), setRows([]), setDate(today()))} style={{ flex: 1 }}>
            <Text style={styles.dateText}>{prettyDay(date)}</Text>
            {date !== today() && <Text style={styles.dateHint}>Tap for today</Text>}
          </Pressable>
          <Pressable onPress={() => changeDay(1)} style={styles.dateButton} hitSlop={8}>
            <Text style={styles.dateButtonText}>›</Text>
          </Pressable>
        </View>
      </View>

      {view && <Legend levels={view.levels} />}

      {notice && (
        <Pressable onPress={() => setNotice(null)} style={styles.notice}>
          <Text style={styles.noticeText}>{notice}</Text>
        </Pressable>
      )}

      {!view && !loadError ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.navy} size="large" />
        </View>
      ) : loadError && !view ? (
        <View style={styles.center}>
          <Text style={styles.errorText}>{loadError}</Text>
          <Pressable style={styles.retry} onPress={() => load(date)}>
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <View style={styles.summary}>
            <Text style={styles.summaryText}>
              {marked} of {rows.length} marked
            </Text>
            <Pressable
              onPress={fill}
              disabled={unmarked === 0 || saving > 0}
              style={[styles.fillButton, (unmarked === 0 || saving > 0) && { opacity: 0.45 }]}
            >
              <Text style={styles.fillText}>
                Everyone else: {good?.label ?? 'Good'}
              </Text>
            </Pressable>
          </View>

          <FlatList
            data={rows}
            keyExtractor={(row) => row.studentId}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ padding: 12, paddingBottom: insets.bottom + 24, gap: 10 }}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={async () => {
                  setRefreshing(true);
                  await load(date);
                  setRefreshing(false);
                }}
              />
            }
            ListEmptyComponent={<Text style={styles.empty}>No students are enrolled in this class.</Text>}
            renderItem={({ item }) => (
              <StudentCard row={item} levels={view?.levels ?? []} onLevel={onLevel} onAbsent={onAbsent} onRemark={onRemark} />
            )}
          />
        </>
      )}

      <RemarkSheet
        row={remarkRow}
        remarks={view?.comments ?? []}
        onClose={() => setRemarkFor(null)}
        onPick={(text) => {
          if (remarkRow) change(remarkRow.studentId, { comment: text });
          setRemarkFor(null);
        }}
      />
    </View>
  );
}

function Legend({ levels }: { levels: Level[] }) {
  return (
    <View style={styles.legend}>
      {levels.map((level) => (
        <View key={level.points} style={styles.legendItem}>
          <View style={[styles.legendDot, { backgroundColor: levelColors[level.points] }]} />
          <Text style={styles.legendText}>
            {level.points} {level.label}
          </Text>
        </View>
      ))}
    </View>
  );
}

const StudentCard = memo(function StudentCard({
  row,
  levels,
  onLevel,
  onAbsent,
  onRemark,
}: {
  row: StudentRow;
  levels: Level[];
  onLevel: (studentId: string, points: number) => void;
  onAbsent: (studentId: string) => void;
  onRemark: (studentId: string) => void;
}) {
  return (
    <View style={[styles.card, row.absent && { borderColor: colors.absent }]}>
      <View style={styles.nameRow}>
        <Text style={styles.name} numberOfLines={1}>
          {row.name}
        </Text>
        <Pressable onPress={() => onRemark(row.studentId)} hitSlop={8}>
          <Text style={styles.remarkLink}>{row.comment ? 'Edit remark' : '+ Remark'}</Text>
        </Pressable>
      </View>

      {row.comment && (
        <Pressable onPress={() => onRemark(row.studentId)}>
          <Text style={styles.remark}>“{row.comment}”</Text>
        </Pressable>
      )}

      <View style={styles.taps}>
        {levels.map((level) => {
          const selected = row.points === level.points && !row.absent;
          const color = levelColors[level.points];
          return (
            <Pressable
              key={level.points}
              onPress={() => onLevel(row.studentId, level.points)}
              accessibilityLabel={`${row.name}: ${level.label}`}
              style={[styles.tap, { borderColor: color }, selected && { backgroundColor: color }]}
            >
              <Text style={[styles.tapText, { color: selected ? colors.white : color }]}>{level.points}</Text>
            </Pressable>
          );
        })}
        <Pressable
          onPress={() => onAbsent(row.studentId)}
          accessibilityLabel={`${row.name}: absent`}
          style={[styles.tap, styles.absentTap, row.absent && { backgroundColor: colors.absent }]}
        >
          <Text style={[styles.tapText, { fontSize: 14, color: row.absent ? colors.white : colors.absent }]}>ABS</Text>
        </Pressable>
      </View>
    </View>
  );
});

function RemarkSheet({
  row,
  remarks,
  onClose,
  onPick,
}: {
  row: StudentRow | null;
  remarks: Remark[];
  onClose: () => void;
  onPick: (text: string | null) => void;
}) {
  const [custom, setCustom] = useState('');
  const insets = useSafeAreaInsets();

  return (
    <Modal visible={row !== null} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={styles.backdrop} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <Text style={styles.sheetTitle}>{row?.name}</Text>
          <Text style={styles.sheetSub}>The remark goes on today&rsquo;s mark.</Text>

          <ScrollView style={{ maxHeight: 280 }} keyboardShouldPersistTaps="handled">
            <View style={styles.chips}>
              {remarks.map((remark) => (
                <Pressable
                  key={remark.id}
                  onPress={() => {
                    setCustom('');
                    onPick(remark.text);
                  }}
                  style={[styles.chip, row?.comment === remark.text && styles.chipOn]}
                >
                  <Text style={[styles.chipText, row?.comment === remark.text && { color: colors.white }]}>
                    {remark.text}
                  </Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>

          <TextInput
            style={styles.customInput}
            value={custom}
            onChangeText={setCustom}
            placeholder="Or write your own…"
            placeholderTextColor={colors.textLight}
            maxLength={300}
          />
          <View style={styles.sheetButtons}>
            {row?.comment ? (
              <Pressable
                onPress={() => {
                  setCustom('');
                  onPick(null);
                }}
              >
                <Text style={styles.removeText}>Remove remark</Text>
              </Pressable>
            ) : (
              <View />
            )}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Pressable
                onPress={() => {
                  setCustom('');
                  onClose();
                }}
                style={styles.sheetSecondary}
              >
                <Text style={styles.sheetSecondaryText}>Cancel</Text>
              </Pressable>
              <Pressable
                disabled={!custom.trim()}
                onPress={() => {
                  const text = custom.trim();
                  setCustom('');
                  onPick(text);
                }}
                style={[styles.sheetPrimary, !custom.trim() && { opacity: 0.45 }]}
              >
                <Text style={styles.sheetPrimaryText}>Save</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  header: { backgroundColor: colors.navy, paddingHorizontal: 12, paddingBottom: 10 },
  titleRow: { flexDirection: 'row', alignItems: 'center' },
  back: { paddingRight: 10 },
  backText: { color: colors.cream, fontSize: 34, lineHeight: 34 },
  title: { flex: 1, color: colors.cream, fontSize: 20, fontWeight: '700' },
  saving: { color: colors.textLight, fontSize: 12 },
  dateRow: { flexDirection: 'row', alignItems: 'center', marginTop: 8, gap: 8 },
  dateButton: { width: 44, height: 40, borderRadius: radius, backgroundColor: colors.navyMid, alignItems: 'center', justifyContent: 'center' },
  dateButtonText: { color: colors.cream, fontSize: 26, lineHeight: 28 },
  dateText: { color: colors.cream, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  dateHint: { color: colors.textLight, fontSize: 11, textAlign: 'center' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 8, backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.border },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 10, height: 10, borderRadius: 5 },
  legendText: { color: colors.textMid, fontSize: 12 },
  notice: { backgroundColor: '#fdecec', padding: 10, borderBottomWidth: 1, borderBottomColor: '#f3c1c1' },
  noticeText: { color: colors.missing, fontSize: 13 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  errorText: { color: colors.missing, textAlign: 'center', lineHeight: 22 },
  retry: { marginTop: 14, backgroundColor: colors.navy, borderRadius: radius, paddingHorizontal: 20, paddingVertical: 12 },
  retryText: { color: colors.cream, fontWeight: '700' },
  summary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 10 },
  summaryText: { color: colors.textMid, fontWeight: '600' },
  fillButton: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.navy, borderRadius: radius, paddingHorizontal: 12, paddingVertical: 8 },
  fillText: { color: colors.navy, fontWeight: '700', fontSize: 13 },
  empty: { textAlign: 'center', color: colors.textMid, marginTop: 40 },
  card: { backgroundColor: colors.white, borderRadius: radius + 2, borderWidth: 1.5, borderColor: colors.border, padding: 12 },
  nameRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  name: { flex: 1, fontSize: 17, fontWeight: '700', color: colors.navy },
  remarkLink: { color: colors.navyLight, fontSize: 13, fontWeight: '600' },
  remark: { color: colors.textMid, fontStyle: 'italic', marginTop: 4 },
  taps: { flexDirection: 'row', gap: 6, marginTop: 10 },
  tap: { flex: 1, height: 48, borderRadius: radius, borderWidth: 2, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white },
  absentTap: { flex: 1.3, borderColor: colors.absent },
  tapText: { fontSize: 20, fontWeight: '800' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: colors.white, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16 },
  sheetTitle: { fontSize: 18, fontWeight: '700', color: colors.navy },
  sheetSub: { color: colors.textMid, fontSize: 13, marginBottom: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderColor: colors.navyLight, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 9 },
  chipOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  chipText: { color: colors.navy, fontSize: 14 },
  customInput: { marginTop: 12, borderWidth: 1, borderColor: colors.border, borderRadius: radius, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, color: colors.text },
  sheetButtons: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 },
  removeText: { color: colors.missing, fontWeight: '600' },
  sheetSecondary: { paddingHorizontal: 14, paddingVertical: 10 },
  sheetSecondaryText: { color: colors.textMid, fontWeight: '600' },
  sheetPrimary: { backgroundColor: colors.navy, borderRadius: radius, paddingHorizontal: 18, paddingVertical: 10 },
  sheetPrimaryText: { color: colors.cream, fontWeight: '700' },
});
