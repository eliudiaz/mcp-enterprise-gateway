import type { AdapterKind, EnterpriseAdapter } from "../types.js";
import { DemoDmsAdapter } from "./demo-dms/adapter.js";
import { ODataErpAdapter } from "./odata/adapter.js";
import { MockODataService } from "./odata/mock-service.js";

export interface AdapterBundle {
  adapter: EnterpriseAdapter;
  odata?: MockODataService;
}

export function createAdapter(kind: AdapterKind): AdapterBundle {
  if (kind === "odata") {
    const odata = new MockODataService();
    return { adapter: new ODataErpAdapter(odata), odata };
  }
  return { adapter: new DemoDmsAdapter() };
}
