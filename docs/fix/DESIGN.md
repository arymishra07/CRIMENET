# Frontend design

Subject: an investigating officer's desk. Audience: police officers and their supervisors in India.
The one job of the product: turn case files into a picture of who is connected to what, where every
part of that picture can be traced back to a file.

## The idea that makes it this product

**No line without a source.** Every link drawn anywhere (link chart, money trail, map) says which
file or record it came from. A solid line is recorded in a file. A dashed marigold line is inferred
by software and needs a person to confirm it. The landing page shows this, and the working screens
keep the same two strokes, so an officer learns them once.

## Tokens

Colour always carries meaning and comes with a word or an icon.

| Role | Light | Dark |
| --- | --- | --- |
| Paper (page) | `#F7F8FA` | `#0D1527` |
| Sheet (panels, tables) | `#FFFFFF` | `#14203A` |
| Well (inputs, table heads) | `#EDEFF4` | `#1C2A48` |
| Ink (text) | `#14213D` | `#E6EAF3` |
| Quiet text | `#53607A` | `#A3AEC6` |
| Cobalt (actions) | `#2447D5` | `#8AA2FF` |
| Marigold (attention, inferred) as text | `#8A5A00` | `#F2B441` |
| Marigold as fill or stroke | `#E8A317` | `#F2B441` |
| Vermilion (threat, failure) | `#B52F26` | `#FF8A7F` |
| Teal (verified) | `#0F6E61` | `#4CC7B3` |

The navigation rail is ink (`#14213D`) in both themes: the spine of the case file.

Contrast, measured: every text colour above is at least 5.1:1 on all three surfaces of its theme.
The brief's marigold `#E8A317` is about 2.2:1 on white, so it is used for strokes and fills only;
marigold words use the darker value. Vermilion and teal are a shade deeper than the brief's for the
same reason.

## Type

IBM Plex Sans with IBM Plex Sans Devanagari, self-hosted from `@fontsource` (no network at run or
build time). IBM Plex Mono only for hashes, case numbers inside tables and other identifiers.

| Use | Size / line | Weight |
| --- | --- | --- |
| Landing headline | 48 / 54 (32 / 38 on phones) | 600 |
| Page title | 26 / 32 | 600 |
| Section title | 18 / 26 | 600 |
| Body | 15 / 23 | 400 |
| Dense table | 14 / 20 | 400 |
| Note | 13 / 18 | 400 |

Sentence case everywhere. No all-caps labels.

## Layout

One 8 px spacing scale (4 for hairline gaps). Content is left aligned. Lists are tables and ruled
rows; a bordered box is used only for a thing that can be picked up as one object (a file, a chart,
a form), never to decorate a number.

```
Workspace
+------------+--------------------------------------------------------------+
| CrimeNet   |  Cases / FIR 112/2026                              user  ◐   |
|            |                                                              |
| Home       |  FIR 112/2026   Open  Routine            [Ask] [Graph] [Map] |
| Cases    ▌ |  Theft near Sample Market                                    |
| People     |  Overview  Timeline  Evidence  People  Link chart  Review    |
| Link chart |  ----------------------------------------------------------  |
| Map        |  Waiting to be imported                                      |
| Phone      |    calls.csv · Call records                  Import records  |
| Money      |  ----------------------------------------------------------  |
| Verify     |  Evidence                                        3 files     |
|            |    fir.pdf        FIR         Done        16 Dec             |
+------------+--------------------------------------------------------------+
```

```
Landing (public, /)
+---------------------------------------------------------------------------+
| CrimeNet                                                        Sign in   |
|                                                                           |
| Every line on the chart            [FIR]──────────(Person A)              |
| leads back to a file.               [Calls]──┐        |  ╲                |
|                                     [Bank] ──┼──(Phone)   (Account)       |
| Short plain sentence.               [Photo]──┘        ┆                   |
| [Sign in]                                        (Person B)  dashed=inferred
|                                     Selected line: "from calls.csv, row 2"|
|---------------------------------------------------------------------------|
| What happens to a file: upload → read → match → connect → ask             |
| Custody: fingerprint on a separate ledger. Access: role and assignment.   |
+---------------------------------------------------------------------------+
```

```
Link chart (ink canvas)                    Money trail (left to right)
+------------------------------+------+    [A/c 1] --₹5,000, 1 Dec--> [A/c 2]
| filters  search  path  fit   | Who/ |        \
|      o───o                   | what |         `--₹2,000, 3 Dec--> [Cash]
|     ╱     ╲┄┄o               | from |
|    o       o          [map]  | where|    Identity merge: two columns, the
| time ────●─────────          |      |    matching reasons between them.
+------------------------------+------+
```

## Navigation

Investigation: Home, Cases, People, Link chart, Map, Phone records, Money trail, Verify a file.
Oversight, shown only to roles that may use it: Audit log, Access requests, Ledger.
Administration: Users.

## Motion

One orchestrated moment: the landing chart assembles from the files, once. Elsewhere motion only
answers an action (a panel opening). With reduced motion the chart is drawn complete.

## Critique of the first draft, and what changed

- The first draft had a hero with a headline, three feature cards and a gradient: the template
  answer. Replaced by a working chart whose lines can be picked to read their source.
- Home was going to be four stat cards. Counts with nothing to do are decoration; home leads with
  the officer's own cases and what is waiting for them.
- A dark "intelligence" theme as default was dropped: officers read documents on this. Light is the
  default, dark is complete, and only chart and map canvases are ink in both.
- The violet "intelligence" colour was removed; inferred things are marigold and dashed, so there is
  one visual word for "a person must check this".
