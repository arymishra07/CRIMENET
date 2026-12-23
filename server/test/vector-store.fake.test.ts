import { FakeVectorStore } from '../src/vector/fake-pinecone.js';
import { vectorStoreContract } from './contracts/vector-store.contract.js';

vectorStoreContract('in-memory fake', () => new FakeVectorStore());
