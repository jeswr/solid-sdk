// AUTHORED-BY Claude Opus 5.6
/** The database that holds one account's copy of one workbook on this device. */
export function workbookMirrorName(webId: string, workbook: string, instanceId?: string) {
  return `suite.sheets.workbook:${JSON.stringify(instanceId === undefined ? [webId, workbook] : [webId, workbook, instanceId])}`;
}
