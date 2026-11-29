// Another phone typing a wrong code again and again: after 10 the phone stops sharing, and then doesn't answer at all
// (internet.py, which asks it as another phone does, says 502). share.yaml checks that its screen says so.
/* global maestro, http, output -- Maestro's own */
const code = maestro.copiedText.replace(/\D/g, "");
const wrong = code === "12345678" ? "87654321" : "12345678";
let answered = 0;
for (let i = 0; i < 12; i++) {
  try {
    const answer = http.get("http://127.0.0.1:19100/phone/data/files", {
      headers: { Authorization: "Bearer " + wrong },
    });
    if (answer.status !== 502) answered++;
  } catch {
    // internet.py not there: nothing answered
  }
}
output.wrong = String(answered);
