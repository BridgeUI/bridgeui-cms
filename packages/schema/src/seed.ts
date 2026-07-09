/**
 * yuji スペース（spaces/yuji/apps/profile）のシードデータ。
 *
 * v0 で「唯一のモデル定義置き場」だったハードコード配列の降格先。
 * モデル定義のランタイムの正は Firestore
 * （spaces/{spaceId}/apps/{appId}/models/{modelId}）であり、
 * この配列は scripts/seed-space.mjs 等による初期投入・移行にのみ使う。
 */

import type { FieldDef, ModelDef } from './types.js'

const authorList: FieldDef = {
  uid: 'authors',
  label: 'Authors',
  type: 'objectList',
  fields: [{ uid: 'data', label: 'Name', type: 'text' }]
}

/** sasaki.dev（Portfolio-v2）用 12 モデルのシード定義 */
export const yujiProfileSeedModels: ModelDef[] = [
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
