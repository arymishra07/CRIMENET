import { useMutation } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';

export interface PackageVerdict {
  verdict: 'authentic' | 'tampered' | 'unsigned';
  signature: 'valid' | 'invalid' | 'missing';
  files: { name: string; status: 'match' | 'altered' | 'missing' }[];
  unexpected: string[];
  manifestHash: string;
  issued: { exportId: string; completedAt: string | null } | null;
  ledger: 'matches' | 'differs' | 'not_anchored' | 'unavailable' | null;
  checkedAt: string;
}

/** Throws unless the server returned a verdict, so no failure can look like a result. */
async function verifyPackage(file: File): Promise<PackageVerdict> {
  const res = (await apiClient.POST('/api/exports/verify', {
    body: { package: file as unknown as string },
    bodySerializer: () => {
      const form = new FormData();
      form.append('package', file);
      return form;
    },
  })) as { data?: { data?: PackageVerdict }; error?: { message?: string } };
  const result = res.data?.data;
  if (res.error || !result || !['authentic', 'tampered', 'unsigned'].includes(result.verdict)) {
    throw new Error(res.error?.message || 'The server did not answer, so nothing was checked.');
  }
  return result;
}

export function useVerifyPackage() {
  return useMutation({ mutationFn: verifyPackage });
}
