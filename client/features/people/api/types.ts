/**
 * Shapes returned by GET /api/people and GET /api/people/{id}. Kept here because the generated
 * types describe both as `any`. A null name means the server withheld it.
 */
export interface PersonSummary {
  id: string;
  fullName: string | null;
  aliases: string[];
  gender: string | null;
  status: 'IDENTIFIED' | 'UNIDENTIFIED';
  isMinor: boolean;
  isProtected: boolean;
  isRedacted: boolean;
  caseCount: number;
  /** Not sent by the list endpoint yet; shown as soon as it is. */
  identitySource?: string | null;
}

export interface PeoplePage {
  total: number;
  page: number;
  pageSize: number;
  people: PersonSummary[];
}

export interface PersonCaseLink {
  /** The entry of the person in the case. One for every part the person has in it. */
  linkId: string;
  caseId: string;
  role: string;
  sensitivity: string;
  firNumber: string;
  firYear: number;
  offenseType: string;
  status: string;
  classification: string;
  policeStation: string;
}

interface AssetClaim {
  ownershipId: string;
  confirmed: boolean;
  reliability: string;
  confidenceScore: number;
}

export interface PhoneAsset extends AssetClaim {
  number: string;
  carrier: string | null;
  devices: { imei: string; imsi: string | null; firstSeen: string; lastSeen: string }[];
}

export interface BankAccountAsset extends AssetClaim {
  bankName: string;
  accountNumber: string;
  ifsc: string;
  holderName: string | null;
  paymentHandles: string[];
}

export interface VehicleAsset extends AssetClaim {
  plateNumber: string;
  vehicleType: string | null;
}

export interface PersonAssetSet {
  phones: PhoneAsset[];
  bankAccounts: BankAccountAsset[];
  vehicles: VehicleAsset[];
}

export interface Relationship {
  id: string;
  kind: 'FAMILY' | 'ASSOCIATE' | 'KNOWN_CRIMINAL_LINK' | 'CO_OCCURRENCE';
  person: { id: string; fullName: string | null; isRedacted: boolean; identitySource?: string | null };
  caseId: string | null;
  occurredAt: string | null;
  reliability: string;
  confidenceScore: number;
}

export interface FaceRecord {
  id: string;
  status: 'PENDING' | 'CONFIRMED' | 'REJECTED';
  sourceKind: string;
  detectorConfidence: number;
  qualityScore: number | null;
  restored: boolean;
  createdAt: string;
  caseId: string;
  evidenceFileId: string;
  fileName: string;
}

export interface MergeRecord {
  id: string;
  sourceId: string;
  targetId: string;
  sourceName: string | null;
  targetName: string | null;
  reason: string | null;
  mergedByName: string;
  mergedAt: string;
  undoneAt: string | null;
}

/** One place a file named this person, as written there. */
export interface NameReading {
  id: string;
  evidenceFileId: string;
  fileName: string;
  wording: string;
  label: string;
  role: string;
  page: number | null;
}

export interface PersonProfile {
  id: string;
  fullName: string | null;
  aliases: string[];
  dateOfBirth: string | null;
  gender: string | null;
  status: 'IDENTIFIED' | 'UNIDENTIFIED';
  identitySource: string | null;
  isMinor: boolean;
  isProtected: boolean;
  isRedacted: boolean;
  cases: PersonCaseLink[];
  assets: PersonAssetSet;
  relationships: Relationship[];
  faces: FaceRecord[];
  merges: MergeRecord[];
  nameReadings?: NameReading[];
}
