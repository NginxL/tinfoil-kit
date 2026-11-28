// Another phone typing a wrong code again and again: after 10 the phone stops sharing, and then doesn't answer at all.
// share.yaml checks that its screen says so.
/* global maestro, http, output -- Maestro's own */
const code = maestro.copiedText.replace(/\D/g, "");
const wrong = code === "12345678" ? "87654321" : "12345678";
let answered = 0;
for (let i = 0; i < 12; i++) {
  try {
    http.get("http://127.0.0.1:8000/data/files", { headers: { Authorization: "Bearer " + wrong } });
    answered++;
  } catch {
    // stopped: nothing listens any more
  }
}
output.wrong = String(answered);
