import Link from 'next/link';
import { CaseChart } from './case-chart';

const STEPS = [
  ['Upload', 'A report, a photograph, call records or a bank statement. Its fingerprint is written to a separate ledger as it arrives.'],
  ['Read', 'Text is read from documents and scans. Names, phone numbers, vehicles and places are picked out for you to check.'],
  ['Match', 'When two files seem to name the same person, you see why, and you decide. A merge can be undone.'],
  ['Connect', 'People, phones and accounts become a chart. Calls and transfers are its lines.'],
  ['Ask', 'Questions are answered with the page they came from. This needs a language model to be set up.'],
] as const;

const SAFEGUARDS = [
  ['Chain of custody', 'Check any file against its fingerprint at any time. A changed file, ledger entry or audit record is reported.'],
  ['Access', 'What an officer sees depends on role, station and assignment. Emergency access is view-only and reviewed.'],
  ['Record', 'Views and downloads are logged. A page on screen carries the name of the person looking at it.'],
  ['Judgement', 'Software proposes; officers decide. Anything inferred is drawn dashed until a person confirms it.'],
] as const;

const signIn = 'inline-block rounded-md bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground hover:opacity-90';

export function LandingPage() {
  return (
    <div className="min-h-svh bg-background text-foreground">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4">
        <span className="text-base font-semibold">CrimeNet</span>
        <Link href="/login" className="text-sm font-medium text-primary hover:underline">Sign in</Link>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-10 px-5 pt-6 pb-16 lg:grid-cols-[2fr_3fr]">
          <div>
            <h1 className="text-[32px] leading-[38px] font-semibold text-balance sm:text-5xl sm:leading-[54px]">
              Every line on the chart leads back to a file.
            </h1>
            <p className="mt-5 max-w-md text-[17px] leading-7 text-muted-foreground">
              CrimeNet reads the papers in a case and draws who is connected to what. Pick a line to see the page or record behind it.
            </p>
            <Link href="/login" className={`mt-7 ${signIn}`}>Sign in to your cases</Link>
          </div>
          <CaseChart />
        </section>

        <section aria-labelledby="steps" className="border-y bg-card">
          <div className="mx-auto max-w-6xl px-5 py-14">
            <h2 id="steps" className="text-2xl font-semibold">What happens to a file</h2>
            <ol className="mt-8 grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-5">
              {STEPS.map(([name, text], index) => (
                <li key={name} className="border-t-2 border-primary pt-3">
                  <h3 className="font-semibold">
                    <span className="mr-2 font-mono text-sm text-muted-foreground">{index + 1}</span>
                    {name}
                  </h3>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">{text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section aria-labelledby="safeguards" className="mx-auto max-w-6xl px-5 py-14">
          <h2 id="safeguards" className="text-2xl font-semibold">What keeps it honest</h2>
          <dl className="mt-6 divide-y border-y">
            {SAFEGUARDS.map(([name, text]) => (
              <div key={name} className="grid gap-1 py-4 sm:grid-cols-[14rem_1fr] sm:gap-6">
                <dt className="font-semibold">{name}</dt>
                <dd className="max-w-2xl text-muted-foreground">{text}</dd>
              </div>
            ))}
          </dl>
          <Link href="/login" className={`mt-8 ${signIn}`}>Sign in</Link>
        </section>
      </main>
    </div>
  );
}
