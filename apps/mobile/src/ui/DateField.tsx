import DateTimePicker, { DateTimePickerAndroid, type DateTimePickerEvent } from "@react-native-community/datetimepicker";
import { CalendarDays, X } from "lucide-react-native";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { AppText } from "./AppText";
import { theme } from "./theme";

/** "2027-03-01" ↔ Date a mediodía local (así ningún huso horario lo corre al día anterior). */
export function dateFromIso(iso: string): Date {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, (month ?? 1) - 1, day ?? 1, 12);
}

export function isoFromDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Campo de fecha (YYYY-MM-DD) con el calendario del sistema. Vacío = sin fecha. */
export function DateField({
  label,
  value,
  onChange,
  display,
  placeholder = "Elegir fecha",
  minimumDate,
  maximumDate,
  error,
  hint,
  testID,
}: {
  label: string;
  value: string;
  onChange: (iso: string) => void;
  /** Cómo se lee la fecha elegida ("1 de marzo de 2027"). */
  display: (iso: string) => string;
  placeholder?: string;
  minimumDate?: Date;
  maximumDate?: Date;
  error?: string | null;
  hint?: string;
  testID?: string;
}) {
  const [iosOpen, setIosOpen] = useState(false);
  const current = value ? dateFromIso(value) : (minimumDate ?? new Date());

  function onPicked(event: DateTimePickerEvent, date?: Date) {
    setIosOpen(false);
    if (event.type === "set" && date) onChange(isoFromDate(date));
  }

  function open() {
    if (Platform.OS === "android") {
      DateTimePickerAndroid.open({ value: current, mode: "date", minimumDate, maximumDate, onChange: onPicked });
    } else {
      setIosOpen(true);
    }
  }

  return (
    <View style={styles.wrapper}>
      <AppText variant="label" tone="strong">
        {label}
      </AppText>
      <View style={[styles.box, error ? styles.boxError : null]}>
        <Pressable
          onPress={open}
          style={styles.press}
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${value ? display(value) : "sin fecha"}`}
          accessibilityHint="Abre el calendario"
          testID={testID}
        >
          <CalendarDays size={20} color={theme.colors.text.muted} />
          <AppText variant="body" tone={value ? "strong" : "muted"}>
            {value ? display(value) : placeholder}
          </AppText>
        </Pressable>
        {value ? (
          <Pressable onPress={() => onChange("")} style={styles.clear} accessibilityRole="button" accessibilityLabel={`Quitar ${label.toLowerCase()}`} hitSlop={8}>
            <X size={18} color={theme.colors.text.muted} />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <AppText variant="caption" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : hint ? (
        <AppText variant="caption">{hint}</AppText>
      ) : null}
      {iosOpen ? <DateTimePicker value={current} mode="date" display="inline" minimumDate={minimumDate} maximumDate={maximumDate} onChange={onPicked} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: theme.space.xs + 2 },
  box: {
    minHeight: theme.controlHeight,
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.colors.app.borderStrong,
    backgroundColor: theme.colors.app.surface,
    flexDirection: "row",
    alignItems: "center",
  },
  boxError: { borderColor: theme.colors.status.danger },
  press: { flex: 1, flexDirection: "row", alignItems: "center", gap: theme.space.sm, paddingHorizontal: theme.space.md + 2, minHeight: theme.controlHeight },
  clear: { paddingHorizontal: theme.space.md, minHeight: theme.controlHeight, justifyContent: "center" },
});
