// Browser entry for the Salafia City road QA pipeline: exposes the pure audit engine so the
// headless runner can call it against the live, graded heightfield.
import { auditRoadNetwork, runAuditOnWindow, summarizeReport } from '../maps/southeast_box/SoutheastBoxRoadAudit';
import { buildRoadMeshes } from '../maps/southeast_box/SoutheastBoxRoads';

(window as any).SALAFIA_ROAD_AUDIT = {
        auditRoadNetwork,
        runAuditOnWindow,
        summarizeReport,
        buildRoadMeshes,
};
