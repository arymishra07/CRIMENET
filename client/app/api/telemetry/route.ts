// @ts-nocheck
import { NextResponse } from 'next/server';

/**
 * Telemetry endpoint for client-side Web Vitals and anonymous performance metrics.
 * Ensures no PII is retained or logged.
 */
export async function POST(request: Request) {
  try {
    const data = await request.json().catch(() => null);
    // Discard any unexpected user identifiers if mistakenly sent
    if (data && typeof data === 'object') {
      delete (data as any).userId;
      delete (data as any).email;
      delete (data as any).ip;
    }

    return new NextResponse(null, { status: 204 });
  } catch {
    return new NextResponse(null, { status: 204 });
  }
}

export async function GET() {
  return NextResponse.json({ status: 'ok', service: 'telemetry-collector' });
}
