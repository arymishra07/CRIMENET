# Synthetic Test Data Guide

CrimeNet is tried out with fictional data only. No real person, number or account belongs in it.

## Loading the sample cases

With the stack running:

```bash
cd server
bun run dev:seed
```

The script signs in with the development sign-in (refused in production), registers seven
fictional cases, uploads an FIR, call records and a bank statement for the first two, imports the
records and adds a small cell tower list. Everything goes through the same endpoints an officer
uses. It skips cases that already exist.

The cases give the map a busy spot, a quieter one and a lone incident, and one phone number
appears in two cases.

## Larger data sets

The [Synthetic_Data_Generator](https://github.com/MEHULARORA11/Synthetic_Data_Generator)
repository produces folders of FIR documents, call records, bank statements and images. Upload
the files through a case's Evidence tab and import the call records and statements there. There
is no bulk loader for those folders.
