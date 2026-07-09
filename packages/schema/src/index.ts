/**
 * Single source of truth for all content model definitions.
 *
 * Consumed by:
 *  - admin/            model-driven CRUD UI
 *  - packages/client/  Newt-compatible read SDK (reference resolution)
 *  - scripts/          Newt export / Firebase import
 *
 * Firestore layout:
 *   contents/{modelUid}/items/{contentId}
 *
 * Field storage (Newt depth=0 compatible):
 *  - text/textarea/html/select: string
 *  - number: number
 *  - boolean: boolean
 *  - date: ISO 8601 string
 *  - image: ImageAsset object (src points to Firebase Storage)
 *  - imageList: ImageAsset[]
 *  - objectList: plain object array (subfields defined in `fields`)
 *  - refList: string[] of content IDs in the target `model`
 *  - _sys: { createdAt, updatedAt } ISO strings
 */

export type FieldType =
  | 'text' // single-line string
  | 'textarea' // multi-line plain string (bibtex, cite, ...)
  | 'html' // HTML string rendered with v-html
  | 'number'
  | 'boolean'
  | 'date' // ISO 8601 string
  | 'select' // string constrained to `options`
  | 'image' // single ImageAsset
  | 'imageList' // ImageAsset[]
  | 'objectList' // embedded object array with `fields` subfields
  | 'refList' // string[] of content IDs of `model`

export interface ImageAsset {
  _id: string
  src: string
  fileName: string
  fileType: string
  width: number | null
  height: number | null
  altText: string
}

export interface FieldDef {
  uid: string
  label: string
  type: FieldType
  required?: boolean
  /** select: allowed values */
  options?: string[]
  /** objectList: subfields (text / textarea / number / boolean only) */
  fields?: FieldDef[]
  /** refList: target modelUid */
  model?: string
}

export interface ModelDef {
  uid: string
  label: string
  /** Newt-style order keys; '-' prefix = descending */
  defaultOrder: string[]
  /** field shown as the row title in the admin list view */
  titleField: string
  fields: FieldDef[]
}

export interface ContentSys {
  createdAt: string
  updatedAt: string
}

export interface ContentBase {
  _id: string
  _sys: ContentSys
  [key: string]: unknown
}

const authorList: FieldDef = {
  uid: 'authors',
  label: 'Authors',
  type: 'objectList',
  fields: [{ uid: 'data', label: 'Name', type: 'text' }]
}

export const models: ModelDef[] = [
  {
    uid: 'profile',
    label: 'Profile',
    defaultOrder: ['priority'],
    titleField: 'title',
    fields: [
      { uid: 'title', label: 'Title (JA)', type: 'text', required: true },
      { uid: 'titleEnglish', label: 'Title (EN)', type: 'text' },
      { uid: 'content', label: 'Content (JA)', type: 'html' },
      { uid: 'contentEnglish', label: 'Content (EN)', type: 'html' },
      { uid: 'isTitleNeeded', label: 'Show title', type: 'boolean' },
      { uid: 'priority', label: 'Priority', type: 'number', required: true }
    ]
  },
  {
    uid: 'statement',
    label: 'Statement',
    defaultOrder: [],
    titleField: 'title',
    fields: [
      { uid: 'title', label: 'Title (JA)', type: 'text', required: true },
      { uid: 'titleEnglish', label: 'Title (EN)', type: 'text' },
      { uid: 'message', label: 'Message (JA)', type: 'html' },
      { uid: 'messageEnglish', label: 'Message (EN)', type: 'html' }
    ]
  },
  {
    uid: 'topimage',
    label: 'Top Image',
    defaultOrder: [],
    titleField: 'title',
    fields: [
      { uid: 'title', label: 'Title', type: 'text', required: true },
      { uid: 'profileimage', label: 'Profile image', type: 'image', required: true }
    ]
  },
  {
    uid: 'history',
    label: 'History / Awards',
    defaultOrder: ['date'],
    titleField: 'title',
    fields: [
      { uid: 'title', label: 'Title (JA)', type: 'text', required: true },
      { uid: 'titleEnglish', label: 'Title (EN)', type: 'text' },
      { uid: 'date', label: 'Date', type: 'date', required: true },
      { uid: 'link', label: 'Link URL', type: 'text' }
    ]
  },
  {
    uid: 'activity',
    label: 'Activity',
    defaultOrder: ['beginDate', 'endDate'],
    titleField: 'organization',
    fields: [
      { uid: 'organization', label: 'Organization (JA)', type: 'text', required: true },
      { uid: 'organizationEnglish', label: 'Organization (EN)', type: 'text' },
      { uid: 'jobTitle', label: 'Job title (JA)', type: 'text' },
      { uid: 'jobTitleEnglish', label: 'Job title (EN)', type: 'text' },
      { uid: 'beginDate', label: 'Begin date', type: 'date', required: true },
      { uid: 'endDate', label: 'End date', type: 'date' },
      { uid: 'isCurrent', label: 'Current', type: 'boolean' }
    ]
  },
  {
    uid: 'career',
    label: 'Career',
    defaultOrder: ['beginDate', 'endDate'],
    titleField: 'organization',
    fields: [
      { uid: 'organization', label: 'Organization (JA)', type: 'text', required: true },
      { uid: 'organizationEnglish', label: 'Organization (EN)', type: 'text' },
      { uid: 'jobTitle', label: 'Job title (JA)', type: 'text' },
      { uid: 'jobTitleEnglish', label: 'Job title (EN)', type: 'text' },
      { uid: 'beginDate', label: 'Begin date', type: 'date', required: true },
      { uid: 'endDate', label: 'End date', type: 'date' },
      { uid: 'isCurrent', label: 'Current', type: 'boolean' }
    ]
  },
  {
    uid: 'paper',
    label: 'Paper',
    defaultOrder: ['year', 'month'],
    titleField: 'title',
    fields: [
      { uid: 'title', label: 'Title (JA)', type: 'text', required: true },
      { uid: 'titleEnglish', label: 'Title (EN)', type: 'text' },
      { uid: 'link', label: 'Link URL', type: 'text' },
      { uid: 'abstract', label: 'Abstract', type: 'html' },
      {
        uid: 'category',
        label: 'Category',
        type: 'select',
        options: [
          'paper-reviewed',
          'paper-no-review',
          'conference-reviewed',
          'conference-no-review',
          'domestic-conference-reviewed',
          'domestic-conference-no-review',
          'thesis'
        ]
      },
      authorList,
      { uid: 'book', label: 'Book', type: 'text' },
      { uid: 'bibtex', label: 'BibTeX', type: 'textarea' },
      { uid: 'cite', label: 'Citation text', type: 'textarea' },
      { uid: 'year', label: 'Year', type: 'text' },
      { uid: 'month', label: 'Month', type: 'text' },
      { uid: 'conference', label: 'Conference', type: 'text' },
      { uid: 'japaneseOnly', label: 'Japanese only', type: 'boolean' }
    ]
  },
  {
    uid: 'work',
    label: 'Work',
    defaultOrder: ['isCurrent', 'beginYear', 'endYear'],
    titleField: 'title',
    fields: [
      { uid: 'title', label: 'Title (JA)', type: 'text', required: true },
      { uid: 'titleEnglish', label: 'Title (EN)', type: 'text' },
      { uid: 'subTitle', label: 'Subtitle (JA)', type: 'text' },
      { uid: 'subTitleEnglish', label: 'Subtitle (EN)', type: 'text' },
      { uid: 'description', label: 'Description (JA)', type: 'html' },
      { uid: 'descriptionEnglish', label: 'Description (EN)', type: 'html' },
      { uid: 'paper', label: 'Papers', type: 'refList', model: 'paper' },
      { uid: 'isCurrent', label: 'Current', type: 'boolean' },
      { uid: 'beginYear', label: 'Begin year', type: 'text' },
      { uid: 'endYear', label: 'End year', type: 'text' },
      { uid: 'image', label: 'Images', type: 'imageList' },
      { uid: 'award', label: 'Awards', type: 'refList', model: 'history' },
      {
        uid: 'link',
        label: 'Links',
        type: 'objectList',
        fields: [
          { uid: 'title', label: 'Title (JA)', type: 'text' },
          { uid: 'titleEnglish', label: 'Title (EN)', type: 'text' },
          { uid: 'url', label: 'URL', type: 'text' }
        ]
      }
    ]
  },
  {
    uid: 'patent',
    label: 'Patent',
    defaultOrder: ['number'],
    titleField: 'title',
    fields: [
      { uid: 'title', label: 'Title', type: 'text', required: true },
      { uid: 'number', label: 'Number', type: 'text' },
      { uid: 'category', label: 'Category', type: 'text' },
      { uid: 'author', label: 'Authors', type: 'objectList', fields: [{ uid: 'data', label: 'Name', type: 'text' }] },
      { uid: 'link', label: 'Link URL', type: 'text' }
    ]
  },
  {
    uid: 'lecture',
    label: 'Lecture',
    defaultOrder: ['date'],
    titleField: 'title',
    fields: [
      { uid: 'title', label: 'Title', type: 'text', required: true },
      { uid: 'date', label: 'Date', type: 'date', required: true },
      { uid: 'place', label: 'Place', type: 'text' }
    ]
  },
  {
    uid: 'publish',
    label: 'Publish',
    defaultOrder: ['date'],
    titleField: 'title',
    fields: [
      { uid: 'title', label: 'Title', type: 'text', required: true },
      { uid: 'date', label: 'Date', type: 'date', required: true },
      { uid: 'link', label: 'Link URL', type: 'text' },
      { uid: 'media', label: 'Media', type: 'text' },
      { uid: 'author', label: 'Authors', type: 'objectList', fields: [{ uid: 'data', label: 'Name', type: 'text' }] }
    ]
  },
  {
    uid: 'media',
    label: 'Media',
    defaultOrder: ['date'],
    titleField: 'title',
    fields: [
      { uid: 'title', label: 'Title', type: 'text', required: true },
      { uid: 'date', label: 'Date', type: 'date', required: true },
      { uid: 'link', label: 'Link URL', type: 'text' },
      { uid: 'media', label: 'Media', type: 'text' }
    ]
  }
]

export const getModel = (uid: string): ModelDef | undefined =>
  models.find((m) => m.uid === uid)

/**
 * Sort items by Newt-style order keys (['-year', 'month'] etc.).
 * Missing values sort first (matches Newt behaviour for sparse fields).
 */
export const sortByOrder = <T extends Record<string, unknown>>(
  items: T[],
  order: string[]
): T[] => {
  if (!order.length) return [...items]
  return [...items].sort((a, b) => {
    for (const key of order) {
      const desc = key.startsWith('-')
      const field = desc ? key.slice(1) : key
      const av = a[field]
      const bv = b[field]
      if (av === bv) continue
      if (av === undefined || av === null || av === '') return desc ? 1 : -1
      if (bv === undefined || bv === null || bv === '') return desc ? -1 : 1
      const cmp = av < bv ? -1 : 1
      return desc ? -cmp : cmp
    }
    return 0
  })
}
