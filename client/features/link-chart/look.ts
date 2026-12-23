/** Colours the chart draws with. They sit on the dark canvas, so each is bright enough to read there. */
import type { NodeKind } from './types';

export const KIND_COLOUR: Record<NodeKind, string> = {
    person: '#8B9BFF',
    phone: '#38BDF8',
    account: '#34D399',
    vehicle: '#C084FC',
    location: '#FB7185',
    evidence: '#94A3B8',
};

/**
 * One colour per group; a chart with more groups than this starts again from the first. None is near
 * marigold, which means "not confirmed: a person must look" and nothing else.
 */
export const GROUP_COLOURS = ['#8B9BFF', '#34D399', '#FB7185', '#38BDF8', '#C084FC', '#A3E635', '#2DD4BF', '#F9A8D4'];

export const groupColour = (index: number) => GROUP_COLOURS[index % GROUP_COLOURS.length]!;

export type ColourBy = 'kind' | 'group';

export interface ChartStyle {
    colourBy: ColourBy;
    /** Boxes grow with the number of their links. */
    sizeByLinks: boolean;
}

export const DEFAULT_STYLE: ChartStyle = { colourBy: 'group', sizeByLinks: true };
