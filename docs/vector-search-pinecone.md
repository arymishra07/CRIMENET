# Vector Search & Pinecone Architecture

CrimeNet leverages **Pinecone** heavily for two completely distinct workflows: Natural Language Semantic Search (narratives) and Biometric Vision Recognition (face matches).

## DEVIATION FROM SPEC: The Multi-Index Strategy

Initially, the build spec (`docs/build-spec-v5.md`) suggested utilizing a single Pinecone index containing all vector representations, differentiating vector types via metadata namespaces. 

**However, we explicitly deviated from this and split the architecture into two dedicated indexes:**
1. `crimenet-narratives` (1536-dimensional embeddings for text-embedding-3-small)
2. `crimenet-faces` (128/512-dimensional embeddings depending on the ResNet/FaceNet model output)

### Why the Deviation?
**1. Dimensionality Mismatch**
The `text-embedding-3-small` OpenAI model produces fixed dimensional vectors (e.g., 1536). Our internal secure `face-recognition-service` utilizes an entirely different model architecture (e.g., dlib/FaceNet) which inherently produces completely different dimensional outputs. Pinecone requires all vectors within a single index to possess identical dimensionality. Thus, forcing them into one index is physically impossible without zero-padding matrices, which destroys nearest-neighbor geometric math.

**2. Metric Mismatch**
Cosine similarity is the preferred distance metric for semantic text embeddings. However, Euclidean distance (L2) is often the mathematically correct metric for facial biometric embeddings. Dedicated indexes allow us to tune the distance metric algorithms optimally per domain.

## The Namespacing Strategy
While we use dedicated indexes for *types* of data, we utilize Pinecone's native `namespace` feature within the `crimenet-narratives` index for *Case Isolation*.
- Vectors are pushed to `namespace: case:{caseId}`.
- When an `INSPECTOR` queries a case via the NL Query interface, the backend explicitly limits the Pinecone retrieval vector search to the exact case namespace.
- This provides an incredibly robust, hardware-level RBAC wall. If an `INSPECTOR` asks "Who was involved in the bank robbery?", the vector database is physically incapable of returning semantic hits from a highly classified organized crime case they do not have the rights to query, as the namespace acts as an absolute boundary.
