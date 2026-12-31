import { odata, TableClient } from '@azure/data-tables';

const ROW = 'event';
const PING_TIMEOUT_MS = 500;

/**
 * Azure Table Storage. The partition key is the watch code. Each battle has one
 * row, plus a small one for everybody who checks in and for each chat message.
 */
export function tableStore({ connectionString, tableName = 'events' }) {
  const local = /UseDevelopmentStorage=true|127\.0\.0\.1|localhost/.test(connectionString);
  const table = TableClient.fromConnectionString(connectionString, tableName, { allowInsecureConnection: local });

  // One JSON column avoids the SDK's number typing. startsAt is there for people
  // browsing the table, and deleteAfter for the clean-up to search on.
  const toEntity = (event) => ({
    partitionKey: event.code,
    rowKey: ROW,
    startsAt: event.startAt ? new Date(event.startAt).toISOString() : '',
    deleteAfter: new Date(event.deleteAfter).toISOString(),
    data: JSON.stringify(event),
  });
  const PREFIX = { viewers: 'v-', messages: 'm-' };
  const crowdRows = (code) => table.listEntities({ queryOptions: { filter: odata`PartitionKey eq ${code} and RowKey ne ${ROW}` } });
  const missing = (error) => error.statusCode === 404;

  return {
    async create(event) {
      try {
        await table.createEntity(toEntity(event));
        return true;
      } catch (error) {
        if (error.statusCode === 409) return false;
        throw error;
      }
    },
    async get(code) {
      try {
        return JSON.parse((await table.getEntity(code, ROW)).data);
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },
    async replace(event) { await table.updateEntity(toEntity(event), 'Replace'); },
    async crowd(code) {
      const crowd = { viewers: [], messages: [] };
      for await (const { rowKey, data } of crowdRows(code)) crowd[rowKey.startsWith(PREFIX.viewers) ? 'viewers' : 'messages'].push(JSON.parse(data));
      return crowd;
    },
    async addToCrowd(code, kind, item) {
      await table.upsertEntity({
        partitionKey: code, rowKey: PREFIX[kind] + item.id, deleteAfter: new Date(item.deleteAfter).toISOString(), data: JSON.stringify(item),
      }, 'Replace');
    },
    async clearCrowd(code) {
      for await (const { partitionKey, rowKey } of crowdRows(code)) await table.deleteEntity(partitionKey, rowKey);
    },
    /** Deletes up to `limit` rows that are past their date, and says how many. */
    async purge(now, limit) {
      const due = table.listEntities({ queryOptions: { filter: odata`deleteAfter lt ${new Date(now).toISOString()}`, select: ['partitionKey', 'rowKey'] } });
      let deleted = 0;
      for await (const { partitionKey, rowKey } of due) {
        // Another instance may have got there first.
        await table.deleteEntity(partitionKey, rowKey).catch((error) => { if (!missing(error)) throw error; });
        if (++deleted === limit) break;
      }
      return deleted;
    },
    async ping() {
      try {
        await table.getEntity('ping', 'ping', { abortSignal: AbortSignal.timeout(PING_TIMEOUT_MS) });
      } catch (error) {
        // "No such row" is a healthy answer. "No such table" is not.
        if (missing(error) && error.details?.odataError?.code !== 'TableNotFound') return;
        throw error;
      }
    },
    /** Local emulator only; in Azure the table comes from infra/main.bicep. */
    async ensureTable() { await table.createTable(); },
  };
}
