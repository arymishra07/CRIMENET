/** Mirrors the chart the server returns (server/src/cases/case-chart.service.ts). */
export type NodeKind = 'person' | 'phone' | 'account' | 'vehicle' | 'location' | 'evidence';
export type LinkKind = 'call' | 'money' | 'owns' | 'association' | 'seen-with' | 'seen-at' | 'named-in' | 'file-link' | 'predicted';

export interface ChartNode {
    id: string;
    kind: NodeKind;
    label: string;
    detail: string | null;
    protected: boolean;
    /** People only. Not sent by the chart endpoint yet; drawn as inferred as soon as it is. */
    identitySource?: string | null;
}

export interface ChartEvent {
    at: string;
    evidenceId: string | null;
    amount?: number;
    seconds?: number;
    /** A text message on a line of calls. */
    sms?: boolean;
}

export interface ChartLink {
    id: string;
    source: string;
    target: string;
    kind: LinkKind;
    note: string | null;
    confirmed: boolean;
    evidenceIds: string[];
    events: ChartEvent[];
}

/** Two phones or accounts first in touch in the days before the incident. */
export interface NewContact {
    kind: 'call' | 'money';
    source: string;
    target: string;
    firstAt: string;
    before: number;
}

export interface CaseChartData {
    nodes: ChartNode[];
    links: ChartLink[];
    evidence: Array<{ id: string; fileName: string; uploadedAt: string; kind?: 'FIR' | 'FIR_SUSPECTED' | 'EVIDENCE' }>;
    truncated: boolean;
    undrawable: number;
    newContacts?: NewContact[];
}

export const NODE_KINDS: Record<NodeKind, string> = {
    person: 'Person',
    phone: 'Phone',
    account: 'Bank account',
    vehicle: 'Vehicle',
    location: 'Place',
    evidence: 'File',
};

/** Only what is not recorded has a dash. A dash on a recorded line would say that nobody confirmed it. */
export const LINK_KINDS: Record<LinkKind, { name: string; colour: string; dash?: string; width: number; directed: boolean }> = {
    call: { name: 'Calls', colour: '#8AA2FF', width: 1.6, directed: true },
    money: { name: 'Money', colour: '#4CC7B3', width: 2.2, directed: true },
    owns: { name: 'Ownership', colour: '#E6EAF3', width: 1.4, directed: false },
    association: { name: 'Association', colour: '#C9B6FF', width: 1.4, directed: false },
    'seen-with': { name: 'Seen together', colour: '#A3AEC6', width: 1.1, directed: false },
    'seen-at': { name: 'Seen at', colour: '#A3AEC6', width: 1.1, directed: false },
    'named-in': { name: 'Named in a file', colour: '#5D6B8F', width: 1.1, directed: false },
    'file-link': { name: 'Files linked by an officer', colour: '#F08FB4', width: 1.8, directed: true },
    predicted: { name: 'Possible (not recorded)', colour: '#F2B441', dash: '7 5', width: 1.6, directed: false },
};

/** A claim nobody has confirmed is drawn like an inference: dashed marigold. */
export function lineStyle(link: Pick<ChartLink, 'kind' | 'confirmed'>) {
    const base = LINK_KINDS[link.kind];
    return link.confirmed ? base : { ...base, colour: LINK_KINDS.predicted.colour, dash: LINK_KINDS.predicted.dash };
}
