/**
 * RestContentStore: the ContentStore implementation used by the stdio server.
 *
 * Reads go through @bridgeuidev/cms-client (public, unauthenticated REST);
 * model definitions and writes go through CmsRest (writes carry a Firebase ID
 * token so firestore.rules enforces membership server-side).
 */
import { createClient, type Client } from '@bridgeuidev/cms-client'
import type { AuthManager } from './auth'
import type { Config } from './config'
import type {
  GetContentArgs,
  GetContentsArgs,
  ModelStore,
  WritableContentStore
} from './core'
import { CmsRest } from './firestore'
import type { ModelDef } from '@portfolio-cms/schema'

export class RestContentStore implements WritableContentStore, ModelStore {
  private readonly rest: CmsRest
  private readonly client: Client

  constructor(config: Config, auth: AuthManager | null = null) {
    this.rest = new CmsRest(config, auth)
    this.client = createClient({
      projectId: config.projectId,
      spaceUid: config.spaceUid,
      appUid: config.appUid,
      host: config.host,
      ssl: config.ssl
    })
  }

  listModels(): Promise<ModelDef[]> {
    return this.rest.listModels()
  }

  getModel(modelUid: string): Promise<ModelDef | null> {
    return this.rest.getModel(modelUid)
  }

  getContents({ modelUid, order, depth, limit, skip }: GetContentsArgs): Promise<unknown> {
    return this.client.getContents({ modelUid, query: { order, depth, limit, skip } })
  }

  getContent({ modelUid, contentId, depth }: GetContentArgs): Promise<unknown> {
    return this.client.getContent({ modelUid, contentId, query: { depth } })
  }

  getRawItem(modelUid: string, contentId: string): Promise<Record<string, unknown> | null> {
    return this.rest.getRawItem(modelUid, contentId)
  }

  writeItem(modelUid: string, contentId: string, fields: Record<string, unknown>): Promise<void> {
    return this.rest.writeItem(modelUid, contentId, fields)
  }

  deleteItem(modelUid: string, contentId: string): Promise<void> {
    return this.rest.deleteItem(modelUid, contentId)
  }

  // ModelStore: space/app are fixed by env config, so the spaceUid/appUid
  // arguments (used by the multi-tenant remote store) are ignored here.

  findModel(
    _spaceUid: string,
    _appUid: string,
    modelUid: string
  ): Promise<{ docId: string; model: ModelDef } | null> {
    return this.rest.findModelDoc(modelUid)
  }

  writeModel(
    _spaceUid: string,
    _appUid: string,
    docId: string | null,
    model: ModelDef
  ): Promise<void> {
    return this.rest.writeModel(docId, model)
  }

  deleteModel(_spaceUid: string, _appUid: string, docId: string): Promise<void> {
    return this.rest.deleteModel(docId)
  }

  countContents(_spaceUid: string, _appUid: string, modelUid: string): Promise<number> {
    return this.rest.countContents(modelUid)
  }
}
