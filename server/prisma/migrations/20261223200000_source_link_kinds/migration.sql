-- Two more things one file can say about another. Existing rows and their readers are not touched.
ALTER TYPE "SourceRelationshipKind" ADD VALUE 'SUPPORTS';
ALTER TYPE "SourceRelationshipKind" ADD VALUE 'CONTRADICTS';
