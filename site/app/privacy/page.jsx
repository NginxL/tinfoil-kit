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

const ML_KIT = "https://developers.google.com/ml-kit/android-data-disclosure";
const ISSUES = `${REPO}/issues/new/choose`;
const EMAIL = "hello@tudorcityventures.com";

export default function Privacy() {
  return (
    <>
      <Header flat links={[[REPO, "GitHub"]]} />
      <main id="top">
        <article className="wrap agent legal">
          <p className="kicker">Privacy&nbsp;· Updated November 28, 2026</p>
          <h1>Privacy</h1>
          <p className="lede">
            Tinfoil Kit has no accounts, no ads and no tracking. What you read, search for and ask, and where you are,
            stay on your device. This page covers the phone app, the kit on a computer and this website.
          </p>

          <h2>The short version</h2>
          <ul>
            <li>We don&apos;t collect personal data, and we run no server that keeps any of yours.</li>
            <li>
              Books and maps download straight from the people who publish them. As with any download, their servers see
              your IP address and which file you asked for.
            </li>
            <li>Tips go through the App Store or Google Play. We never see your name or card.</li>
          </ul>

          <h2>The phone app</h2>
          <p>On your phone, and nowhere else:</p>
          <ul>
            <li>Your books, the map, your searches, your questions and their answers.</li>
            <li>
              Where you are. The app asks for your location only to show it on the map when you tap the button, and
              never sends it anywhere.
            </li>
            <li>
              What the camera sees. The app uses the camera only to read a kit&apos;s or another phone&apos;s QR code
              when you scan one, and reads it on the phone.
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
              tinfoilkit.com, at most once a day: a small settings file that says which words the tip jar shows. The
              request carries no ID and no cookies.
            </li>
          </ul>
          <p>
            These are ordinary downloads. Each server sees your IP address and what you asked for, under its own privacy
            policy, and the app sends nothing else: no ID, no account and no record of what you read. Big downloads wait
            for Wi-Fi unless you allow mobile data.
          </p>

          <h3>The phone&apos;s AI</h3>
          <ul>
            <li>
              On an iPhone, Ask uses the AI built into the phone (Apple Intelligence). Your question and the passages it
              reads stay on the phone.
            </li>
            <li>
              On Android, Ask uses Gemini Nano, which runs on the phone through Google&apos;s ML Kit. Your question and
              the answer stay on the phone, but ML Kit sends Google diagnostics and usage statistics, such as the
              phone&apos;s model and system version, the app&apos;s version, how long an answer took, error codes and an
              ID for the installation. <a href={ML_KIT}>ML Kit&apos;s data disclosure</a> lists what it collects; your
              questions and answers aren&apos;t part of it.
            </li>
            <li>Phones without a built-in AI use Search alone, which never leaves the phone.</li>
          </ul>

          <h3>Sharing between devices</h3>
          <p>
            Copying books and the map from a Tinfoil Kit or another phone, and sharing yours, goes straight between the
            devices over your Wi-Fi, encrypted and behind an access code. Nothing passes through us or the internet.
            AirDrop and Quick Share work as Apple and Google make them.
          </p>

          <h3>Tips</h3>
          <p>
            Tips are in-app purchases through the App Store or Google Play, which handle the payment. They unlock
            nothing. We see the stores&apos; sales reports: how many of each tip, and in which countries, not who. The
            app picks which words its tip jar shows with a random number that never leaves the phone.
          </p>

          <h3>Crash reports</h3>
          <p>
            The app has no analytics or crash reporting of its own. If you&apos;ve chosen in your phone&apos;s settings
            to share analytics with app developers, Apple or Google may pass us crash reports and usage statistics
            without your name.
          </p>

          <h3>Removing it</h3>
          <p>
            Everything the app keeps is on your phone, and deleting the app deletes it. Books stay out of your iCloud
            and Google backups. We keep nothing about you, so there&apos;s nothing to ask us to delete.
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
