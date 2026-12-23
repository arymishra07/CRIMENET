import { NewCaseForm } from '@/features/cases/components/new-case/new-case-form';

export default async function NewCasePage({ searchParams }: { searchParams: Promise<{ fir?: string | string[] }> }) {
  const { fir } = await searchParams;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-8">
      <h1 className="text-2xl font-bold tracking-tight">Register a new case</h1>
      <NewCaseForm fromFile={typeof fir === 'string' ? fir : undefined} />
    </div>
  );
}
