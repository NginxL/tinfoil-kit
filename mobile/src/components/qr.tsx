import makeQR from "qrcode-generator";
import { useMemo } from "react";
import { StyleSheet, View } from "react-native";

const QUIET = 4; // modules of white all round, which readers need

// A QR code: black on white whatever the theme, since readers want it that way round, each dark run of a row one view,
// in whole points per module so none blurs. `size` is the most room it may take, in points.
export function QR({ text, size, testID }: { text: string; size: number; testID?: string }) {
  const { count, runs } = useMemo(() => {
    const qr = makeQR(0, "M");
    qr.addData(text);
    qr.make();
    const count = qr.getModuleCount();
    const runs: { row: number; from: number; length: number }[] = [];
    for (let row = 0; row < count; row++) {
      let col = 0;
      while (col < count) {
        if (!qr.isDark(row, col)) {
          col++;
          continue;
        }
        const from = col;
        while (col < count && qr.isDark(row, col)) col++;
        runs.push({ row, from, length: col - from });
      }
    }
    return { count, runs };
  }, [text]);
  const cell = Math.max(1, Math.floor(size / (count + 2 * QUIET)));
  const side = cell * (count + 2 * QUIET);
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="image"
      accessibilityLabel="QR code"
      style={[styles.code, { width: side, height: side }]}
    >
      {runs.map(({ row, from, length }) => (
        <View
          key={`${row}.${from}`}
          style={[
            styles.dark,
            { top: (row + QUIET) * cell, left: (from + QUIET) * cell, width: length * cell, height: cell },
          ]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  code: { backgroundColor: "#fff", alignSelf: "center" },
  dark: { position: "absolute", backgroundColor: "#000" },
});
