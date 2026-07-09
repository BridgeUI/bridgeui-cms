/**
 * Shared helpers for walking image/imageList fields of the intermediate
 * (Firestore-ready) item shape. Used by both export-newt.mjs (to know what
 * to download) and import-firebase.mjs (to know what to upload / rewrite).
 */

export const sanitizeFileName = (name) => String(name).replace(/[/\\]/g, '_')

/**
 * Walk every image/imageList field of `items` (for the given model) and
 * record each unique asset (keyed by asset._id) into `assetsById`.
 */
export function collectAssets(model, items, assetsById) {
  for (const item of items) {
    for (const field of model.fields) {
      if (field.type === 'image') {
        const asset = item[field.uid]
        if (asset?._id) assetsById.set(asset._id, asset)
      } else if (field.type === 'imageList') {
        for (const asset of item[field.uid] ?? []) {
          if (asset?._id) assetsById.set(asset._id, asset)
        }
      }
    }
  }
}
