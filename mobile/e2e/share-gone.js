// Off the sharing screen, the phone shares nothing: its port doesn't answer, even with the code it had. internet.py
// asks it as another phone does, and says 502 when nothing answers.
/* global maestro, http, output -- Maestro's own */
const code = maestro.copiedText.replace(/\D/g, "");
let gone = "ok";
try {
  const answer = http.get("http://127.0.0.1:19100/phone/data/files", { headers: { Authorization: "Bearer " + code } });
  if (answer.status !== 502) gone = "it answered " + answer.status;
} catch {
  gone = "ok";
}
output.gone = gone;
