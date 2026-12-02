import Header from "@/components/header";
import { Footer, LICENSES, pageMetadata, REPO } from "@/components/site";

// Privacy, for the phone app, the kit and this site: what stays on the device and what goes where. The App Store and
// Google Play link here, so every place the app reaches is named, and a change to what it sends changes this page.
export const metadata = pageMetadata({
  path: "/privacy",
  title: "Privacy | Tinfoil Kit",
  description:
    "Tinfoil Kit has no accounts, no ads and no tracking. What the phone app, the kit and this website keep, and the few places they go online.",
});

const ISSUES = `${REPO}/issues/new/choose`;
const EMAIL = "hello@tudorcityventures.com";

export default function Privacy() {
  return (
    <>
      <Header flat links={[[REPO, "GitHub"]]} />
      <main id="top">
        <article className="wrap agent legal">
          <p className="kicker">Privacy&nbsp;· Updated November 29, 2026</p>
          <h1>Privacy</h1>
          <p className="lede">
            Tinfoil Kit has no accounts, no ads and no tracking. What you read, search for and ask, and where you are,
            stay on your device. This page covers the phone app, the kit on a computer and this website.
          </p>

          <h2>The short version</h2>
          <ul>
            <li>
              We collect no personal data unless you send it: feedback, an answer you report, or a founding
              backer&apos;s name for the Supporters page. We run no server that keeps any of yours.
            </li>
            <li>
              Books, maps and the phone&apos;s AI download straight from the people who publish them. As with any
              download, their servers see your IP address and which file you asked for.
            </li>
            <li>
              When something goes wrong in the phone app, it sends a crash report with nothing that says who you are,
              which you can turn off. Feedback goes only when you send it.
            </li>
            <li>Tips and backing go through the App Store or Google Play. We never see your card.</li>
          </ul>

          <h2>The phone app</h2>
          <p>On your phone, and nowhere else:</p>
          <ul>
            <li>Your books, the map, your searches, your questions and their answers, unless you report an answer.</li>
            <li>
              Where you are. The app uses your location only when you ask: to show it on the map, and for directions
              from where you are, which keep following it with the screen off until you arrive or end them. It never
              sends it anywhere.
            </li>
            <li>
              What the camera sees. The app uses the camera only to read a kit&apos;s or another phone&apos;s QR code
              when you scan one, and reads it on the phone.
            </li>
            <li>
              What you say. When you tap the microphone, the phone itself turns your voice into text, and the sound
              never leaves it.
            </li>
          </ul>
          <p>The app goes online only to reach these places:</p>
          <ul>
            <li>
              Kiwix (library.kiwix.org and download.kiwix.org, which hands each download to a mirror near you): the list
              of books, the books you pick, and the checksums the app checks them against.
            </li>
            <li>
              Protomaps (build.protomaps.com, build-metadata.protomaps.dev and protomaps.github.io): the parts of the
              world map for the place you pick, and the map&apos;s fonts and icons.
            </li>
            <li>
              Geofabrik (download.geofabrik.de): the road data for the place you pick, which the phone turns into
              directions and address search.
            </li>
            <li>
              Hugging Face (huggingface.co, which hands the download to its own servers): on a phone without an AI built
              in, the AI, once, when you ask for it.
            </li>
            <li>
              tinfoilkit.com, at most once a day: a small settings file for the tip jar. The request carries no ID and
              no cookies.
            </li>
            <li>Sentry (sentry.io, in the US): crash reports, and feedback you send, as below.</li>
          </ul>
          <p>
            The downloads are ordinary ones. Each server sees your IP address and what you asked for, under its own
            privacy policy, and the app sends nothing else: no ID, no account and no record of what you read. Big
            downloads wait for Wi-Fi unless you allow mobile data.
          </p>

          <h3>The phone&apos;s AI</h3>
          <ul>
            <li>
              On an iPhone with Apple Intelligence, Ask uses the AI built into the phone. Your question and the passages
              it reads stay on the phone.
            </li>
            <li>
              On Android, and on an iPhone without Apple Intelligence, Ask uses Gemma, Google&apos;s open AI, which the
              app downloads once from Hugging Face and runs on the phone. Your question, the passages it reads and the
              answer stay on the phone, and the AI sends nothing to Google or anyone else.
            </li>
          </ul>

          <h3>Sharing between devices</h3>
          <p>
            Copying books and the map from a Tinfoil Kit or another phone, and sharing yours, goes straight between the
            devices over your Wi-Fi, encrypted and behind an access code. Nothing passes through us or the internet.
            AirDrop and Quick Share work as Apple and Google make them.
          </p>

          <h3>Tips and founding backers</h3>
          <p>
            Tips and backing are in-app purchases through the App Store or Google Play, which handle the payment. They
            unlock nothing. A yearly tip is a subscription the store renews until you cancel it there. We see the
            stores&apos; sales reports: how many of each, and in which countries, not who. The app picks which price its
            backer&apos;s spot shows with a random number that never leaves the phone.
          </p>
          <p>
            A founding backer can send a name to show, an idea for their avatar and a message, each optional, for their
            spot on the Supporters page. They go to Sentry with the store&apos;s receipt, which shows the purchase is
            theirs: the day they bought and, from Apple, their country and the price. No email and no account. A person
            checks each one, and what they approve goes into the app and its public code for good: the name, an avatar
            made from the idea, and the message. A change reaches later versions only.
          </p>

          <h3>Crash reports and feedback</h3>
          <p>
            When the app crashes, freezes or something in it fails, it sends a report to Sentry, which we use to fix it:
            what went wrong and where in the app&apos;s code, the last few things the app did (with web addresses cut
            down to the server&apos;s name), the app&apos;s version and the phone&apos;s model and system version.
            Reports carry no ID, no account and no IP address, and nothing you read, search for, ask or say. Send crash
            reports, in Settings, turns them off. While all is well the app sends nothing: no usage and no performance
            data.
          </p>
          <p>
            Send feedback, in Settings, sends what you write or say there, with the app&apos;s version and the
            phone&apos;s model and system. Only the text you send leaves the phone. Report, under an answer in Ask,
            sends that question and its answer, with the titles of the passages it read, the same way, once you say so.
            Sentry keeps reports and feedback for at most 90 days. If you&apos;ve chosen in your phone&apos;s settings
            to share analytics with app developers, Apple or Google may also pass us crash reports and usage statistics
            without your name.
          </p>

          <h3>Removing it</h3>
          <p>
            Everything the app keeps is on your phone, and deleting the app deletes it. Books stay out of your iCloud
            and Google backups. Crash reports and feedback carry nothing that ties them to you, so we can&apos;t pick
            out yours; to have feedback you sent deleted, write to us with what it said. To take a founding
            backer&apos;s spot out, write to us: the next version leaves it out, though earlier versions and the
            code&apos;s history keep it.
          </p>

          <h2>The kit on a computer</h2>
          <p>
            The kit runs on your computer or drive, and its servers answer only that computer, unless you turn on
            sharing with your home network, which takes an access code. Its AI runs on the computer too. It goes online
            only when you set it up or update it, and then only to the places it downloads from: GitHub, Kiwix, Hugging
            Face, Protomaps, Geofabrik, GraphHopper, Adoptium, Maven Central and npm, plus any source you add yourself.
            It sends no usage data anywhere.
          </p>

          <h2>This website</h2>
          <p>
            No analytics, no cookies and no ads. Vercel hosts it and, like any web host, sees the IP address of each
            visit. It has one Amazon affiliate link, for a drive, and Amazon&apos;s privacy policy applies once you
            follow it.
          </p>

          <h2>Children</h2>
          <p>Tinfoil Kit isn&apos;t made for children, and it doesn&apos;t knowingly collect anything from anyone.</p>

          <h2>Changes and questions</h2>
          <p>
            If any of this changes, this page will say so, with a new date. The code is public, so anyone can check what
            it says here: <a href={REPO}>github.com/tudor-city-ventures/tinfoil-kit</a>, with the licenses of what it
            downloads in <a href={LICENSES}>THIRD-PARTY.md</a>. Tinfoil Kit is made by Tudor City Ventures LLC. For a
            question, write to <a href={`mailto:${EMAIL}`}>{EMAIL}</a> or <a href={ISSUES}>open an issue on GitHub</a>.
          </p>
        </article>
      </main>
      <Footer />
    </>
  );
}
