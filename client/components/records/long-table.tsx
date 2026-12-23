'use client';

import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { count, some } from '@/lib/ist';
import { cn } from '@/lib/utils';

export interface Column<Row> {
  head: string;
  cell: (row: Row) => ReactNode;
  /** A figure: to the right, so that the digits stand under each other. */
  figure?: boolean;
}

const STEP = 50;

/** A table that grows on demand: thousands of rows at once would stop the page. */
export function LongTable<Row>({ label, columns, rows, keyOf, chosen }: {
  label: string;
  columns: Column<Row>[];
  rows: Row[];
  keyOf: (row: Row, index: number) => string;
  chosen?: (row: Row) => boolean;
}) {
  const [shown, setShown] = useState(STEP);
  const left = rows.length - shown;
  return (
    <div className="space-y-2">
      <div className="rounded-lg border bg-card">
        <Table aria-label={label}>
          <TableHeader>
            <TableRow>{columns.map((c) => <TableHead key={c.head} className={cn('h-9 whitespace-normal', c.figure && 'text-right')}>{c.head}</TableHead>)}</TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, shown).map((row, index) => (
              <TableRow key={keyOf(row, index)} data-state={chosen?.(row) ? 'selected' : undefined}>
                {columns.map((c) => <TableCell key={c.head} className={cn('align-top', c.figure && 'text-right tabular-nums')}>{c.cell(row)}</TableCell>)}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {left > 0 && (
        <p className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <Button variant="outline" size="sm" onClick={() => setShown((n) => n + STEP)}>Show {count(Math.min(STEP, left))} more</Button>
          {some(left, 'row')} below. {count(rows.length)} in all.
        </p>
      )}
    </div>
  );
}
