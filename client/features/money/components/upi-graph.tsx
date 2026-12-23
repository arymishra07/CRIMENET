'use client';

import { count } from '@/lib/ist';
import type { MoneyMap, MoneyNode } from '../api/use-money';
import { rupees } from '../lib/words';

const ROW = 40;
const BOX = 30;
const ACCOUNT_X = 130;
const ACCOUNT_W = 170;
const HANDLE_X = 370;
const HANDLE_W = 200;
const WIDTH = HANDLE_X + HANDLE_W;
/** Beyond this the picture is taller than it is useful; the rest are reached from the account list. */
const MOST_ACCOUNTS = 30;

/** A protected person's account has a stand-in id; nothing can be asked about it. */
const isNamed = (id: string) => !id.startsWith('protected-');
const clip = (text: string) => (text.length > 26 ? `${text.slice(0, 25)}…` : text);

/** Handles of each account, by account id. */
export function handlesOf(map: MoneyMap): Map<string, MoneyNode[]> {
  const byId = new Map(map.nodes.map((node) => [node.id, node]));
  const handles = new Map<string, MoneyNode[]>();
  for (const edge of map.edges) {
    if (edge.type !== 'HAS_VPA') continue;
    const handle = byId.get(edge.target);
    if (handle) handles.set(edge.source, [...(handles.get(edge.source) ?? []), handle]);
  }
  return handles;
}

/** Accounts joined to their UPI handles, and the money that moved between them. */
export function UpiGraph({ map, chosen, onChoose }: { map: MoneyMap; chosen: string; onChoose: (id: string) => void }) {
  const handles = handlesOf(map);
  if (handles.size === 0) {
    return <p className="text-sm text-muted-foreground">No UPI handle is recorded for the accounts in this case.</p>;
  }

  const transfers = map.edges.filter((edge) => edge.type === 'TRANSACTED' && edge.source !== edge.target);
  // An account with a handle, or one that paid or was paid by such an account.
  const wanted = new Set(handles.keys());
  for (const edge of transfers) {
    if (handles.has(edge.source)) wanted.add(edge.target);
    if (handles.has(edge.target)) wanted.add(edge.source);
  }
  const all = map.nodes.filter((node) => node.type === 'ACCOUNT' && wanted.has(node.id));
  const accounts = all.slice(0, MOST_ACCOUNTS);

  // Each account takes as many rows as it has handles, and at least one.
  const spans = accounts.map((account) => Math.max(1, handles.get(account.id)?.length ?? 0));
  const placed = accounts.map((account, i) => {
    const top = spans.slice(0, i).reduce((sum, span) => sum + span, 0) * ROW;
    return {
      account,
      y: top + (spans[i]! * ROW) / 2,
      own: (handles.get(account.id) ?? []).map((handle, index) => ({ handle, y: top + index * ROW + ROW / 2 })),
    };
  });
  const height = spans.reduce((sum, span) => sum + span, 0) * ROW;
  const at = new Map(placed.map((row) => [row.account.id, row.y]));
  const label = new Map(accounts.map((account) => [account.id, account.label]));

  return (
    <figure className="space-y-2 rounded-lg border p-3">
      <figcaption className="text-sm font-semibold">UPI handles</figcaption>
      <div className="max-h-96 overflow-auto">
        <svg
          role="group"
          aria-label="UPI handles and the accounts they are linked to"
          viewBox={`0 0 ${WIDTH} ${height}`}
          width={WIDTH}
          height={height}
          className="text-foreground"
        >
          <defs>
            <marker id="upi-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M0 0 L8 4 L0 8 z" fill="#4CC7B3" />
            </marker>
          </defs>

          {transfers.map((edge) => {
            const from = at.get(edge.source);
            const to = at.get(edge.target);
            if (from === undefined || to === undefined) return null;
            // Bows to the left; the further apart the two accounts, the wider the bow.
            const bow = ACCOUNT_X - Math.min(120, 30 + Math.abs(to - from) / 3);
            const amount = edge.amount === undefined ? '' : rupees(edge.amount);
            return (
              <g key={`${edge.source}>${edge.target}`}>
                <title>{`${label.get(edge.source)} paid ${label.get(edge.target)} ${amount}`.trim()}</title>
                <path
                  d={`M ${ACCOUNT_X} ${from + 4} C ${bow} ${from + 4}, ${bow} ${to - 4}, ${ACCOUNT_X} ${to - 4}`}
                  fill="none"
                  stroke="#4CC7B3"
                  strokeWidth="1.6"
                  markerEnd="url(#upi-arrow)"
                />
                <text x={(bow + ACCOUNT_X) / 2 - 14} y={(from + to) / 2 + 3} textAnchor="end" fontSize="10" fill="currentColor">
                  {amount}
                </text>
              </g>
            );
          })}

          {placed.map(({ account, y, own }) => (
            <g key={account.id}>
              {own.map(({ handle, y: handleY }) => (
                <g key={handle.id}>
                  <title>{`Account ${account.label} has the handle ${handle.label}`}</title>
                  <line x1={ACCOUNT_X + ACCOUNT_W} y1={y} x2={HANDLE_X} y2={handleY} stroke="currentColor" strokeOpacity="0.5" />
                  <rect x={HANDLE_X} y={handleY - BOX / 2} width={HANDLE_W - 1} height={BOX} rx={BOX / 2} fill="none" stroke="currentColor" strokeOpacity="0.35" />
                  <text x={HANDLE_X + 12} y={handleY + 4} fontSize="12" fill="currentColor">{clip(handle.label)}</text>
                </g>
              ))}
              <g
                {...(isNamed(account.id) && {
                  role: 'button',
                  tabIndex: 0,
                  'aria-label': `Follow account ${account.label}`,
                  'aria-pressed': chosen === account.id,
                  className: 'cursor-pointer',
                  onClick: () => onChoose(account.id),
                  onKeyDown: (event: React.KeyboardEvent) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    onChoose(account.id);
                  },
                })}
              >
                <rect
                  x={ACCOUNT_X}
                  y={y - BOX / 2}
                  width={ACCOUNT_W}
                  height={BOX}
                  rx={6}
                  fill="currentColor"
                  fillOpacity={chosen === account.id ? 0.15 : 0.04}
                  stroke="currentColor"
                  strokeOpacity={chosen === account.id ? 0.9 : 0.35}
                />
                <text x={ACCOUNT_X + 10} y={y + 4} fontSize="12" className="font-mono" fill="currentColor">{account.label}</text>
              </g>
            </g>
          ))}
        </svg>
      </div>
      <p className="text-xs text-muted-foreground">
        A plain line joins an account to its handle. An arrow is money moved, added up.
        {all.length > accounts.length && ` Showing ${count(accounts.length)} of ${count(all.length)} accounts; the others are in the list of accounts above.`}
      </p>
    </figure>
  );
}
