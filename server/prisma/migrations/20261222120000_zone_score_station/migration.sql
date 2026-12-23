-- Zone scores are also kept for each police station, so the map can filter without working them out again.
ALTER TABLE "crime_zone_score" ADD COLUMN "stationKey" TEXT NOT NULL DEFAULT 'ALL';
DROP INDEX "crime_zone_score_h3Index_offenseKey_key";
CREATE UNIQUE INDEX "crime_zone_score_h3Index_offenseKey_stationKey_key" ON "crime_zone_score"("h3Index", "offenseKey", "stationKey");
