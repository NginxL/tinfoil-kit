import Header from "@/components/header";
import { Footer, pageMetadata, REPO } from "@/components/site";

// Support, which the App Store and Google Play link to: who to write to, where bugs go, and who handles purchases.
export const metadata = pageMetadata({
  path: "/support",
  title: "Support | Tinfoil Kit",
  description:
    "Get help with Tinfoil Kit, the phone app or the kit on a computer: write to us, or report a bug on GitHub.",
});

const EMAIL = "hello@tudorcityventures.com";

export default function Support() {
  return (
    <>
      <Header flat links={[[REPO, "GitHub"]]} />
      <main id="top">
        <article className="wrap agent legal">
          <p className="kicker">Support</p>
          <h1>Get help</h1>
          <p className="lede">
            A question about the phone app or the kit on a computer, or something that isn&apos;t working? Write to us
            at <a href={`mailto:${EMAIL}`}>{EMAIL}</a>.
          </p>

          <h2>Something broke</h2>
          <p>
            <a href={`${REPO}/issues/new/choose`}>Open an issue on GitHub</a>, where the phone app and the kit each have
            a form. Say what you did, what happened and which phone or computer it was, so we can try it ourselves.
          </p>

          <h2>The kit on a computer</h2>
          <p>
            <a href={`${REPO}/blob/main/kit/GUIDE.md`}>The guide</a> covers setting it up, updating it and what to do
            when something fails. It&apos;s in every kit too.
          </p>

          <h2>Tips</h2>
          <p>
            Tips go through the App Store or Google Play, and they unlock nothing. For a refund, ask{" "}
            <a href="https://reportaproblem.apple.com">Apple</a> or{" "}
            <a href="https://support.google.com/googleplay/answer/2479637">Google Play</a>, which handle the payment.
          </p>

          <h2>Medical questions</h2>
          <p>
            Tinfoil Kit is a reference, not a doctor. In an emergency, get trained medical help whenever you can reach
            it.
          </p>

          <h2>Privacy</h2>
          <p>
            What the app keeps and the few places it goes online are on the <a href="/privacy">privacy page</a>.
          </p>
        </article>
      </main>
      <Footer />
    </>
  );
}
