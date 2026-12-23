import api from './client'

// ── Auth ──────────────────────────────────────────────────────────────────────

export const authApi = {
  login:         (payload) => api.post('/auth/login/', payload),
  logout:        ()        => api.post('/auth/logout/'),
  me:            ()        => api.get('/auth/me/'),
  updateProfile: (payload) => api.patch('/auth/me/', payload),
  // Same endpoint, multipart — for payloads that include a file (logo upload).
  updateProfileForm: (formData) => api.patch('/auth/me/', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
  refresh:       (refresh) => api.post('/auth/refresh/', { refresh }),

  // PC storage config (Integrations → Storage tab)
  storageConfig:       ()        => api.get('/auth/print-center/storage-config/'),
  updateStorageConfig: (payload) => api.patch('/auth/print-center/storage-config/', payload),
}

// ── SuperAdmin ────────────────────────────────────────────────────────────────

export const superAdminApi = {
  // Dashboard stats
  dashboardStats:     ()               => api.get('/auth/superadmin/dashboard-stats/'),

  // Print center management
  printCenters:       (params)         => api.get('/auth/superadmin/print-centers/', { params }),
  printCenter:        (pk)             => api.get(`/auth/superadmin/print-centers/${pk}/`),
  createPrintCenter:  (formData)       => api.post('/auth/superadmin/print-centers/create/', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
  updatePrintCenter:  (pk, formData)   => api.patch(`/auth/superadmin/print-centers/${pk}/`, formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
  impersonatePrintCenter: (pk)         => api.post(`/auth/superadmin/print-centers/${pk}/impersonate/`),
  printCenterAnalytics:   (pk, params) => api.get(`/auth/superadmin/print-centers/${pk}/analytics/`, { params }),
  printCenterAnalyticsXlsx: (pk, params) => api.get(
    `/auth/superadmin/print-centers/${pk}/analytics/`,
    { params: { ...params, format: 'xlsx' }, responseType: 'blob' },
  ),

  // Pricing tiers
  pricingTiers:       (pk)             => api.get(`/auth/superadmin/print-centers/${pk}/tiers/`),
  createPricingTier:  (pk, payload)    => api.post(`/auth/superadmin/print-centers/${pk}/tiers/`, payload),
  updatePricingTier:  (pk, tpk, data)  => api.patch(`/auth/superadmin/print-centers/${pk}/tiers/${tpk}/`, data),
  deletePricingTier:  (pk, tpk)        => api.delete(`/auth/superadmin/print-centers/${pk}/tiers/${tpk}/`),

  // Invoices
  invoices:           (params)         => api.get('/auth/superadmin/invoices/', { params }),
  updateInvoice:      (pk, payload)    => api.patch(`/auth/superadmin/invoices/${pk}/`, payload),

  // Platform catalog — products
  products:           (params)         => api.get('/catalog/platform-products/', { params }),
  product:            (pk)             => api.get(`/catalog/platform-products/${pk}/`),
  createProduct:      (payload)        => api.post('/catalog/platform-products/', payload),
  updateProduct:      (pk, payload)    => api.patch(`/catalog/platform-products/${pk}/`, payload),
  deleteProduct:      (pk)             => api.delete(`/catalog/platform-products/${pk}/`),

  // Platform product variants
  productVariants:      (pk)               => api.get(`/catalog/platform-products/${pk}/variants/`),
  createVariant:        (pk, payload)      => api.post(`/catalog/platform-products/${pk}/variants/`, payload),
  updateVariant:        (pk, vpk, payload) => api.patch(`/catalog/platform-products/${pk}/variants/${vpk}/`, payload),
  deleteVariant:        (pk, vpk)          => api.delete(`/catalog/platform-products/${pk}/variants/${vpk}/`),

  // Excel template & bulk upload
  downloadTemplate:   ()               => api.get('/catalog/platform-products/template/', { responseType: 'blob' }),
  uploadProducts:     (formData)       => api.post('/catalog/platform-products/upload/', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),

  // Platform catalog — categories & brands
  categories:         ()               => api.get('/catalog/categories/'),
  createCategory:     (payload)        => api.post('/catalog/categories/', payload),
  updateCategory:     (pk, payload)    => api.patch(`/catalog/categories/${pk}/`, payload),
  deleteCategory:     (pk)             => api.delete(`/catalog/categories/${pk}/`),
  brands:             ()               => api.get('/catalog/brands/'),
  createBrand:        (payload)        => api.post('/catalog/brands/', payload),
  updateBrand:        (pk, payload)    => api.patch(`/catalog/brands/${pk}/`, payload),
  deleteBrand:        (pk)             => api.delete(`/catalog/brands/${pk}/`),
}

// ── Sub-user management (Print Center) ───────────────────────────────────────

export const subUsersApi = {
  list:         (params)          => api.get('/auth/print-center/sub-users/', { params }),
  create:       (payload)         => api.post('/auth/print-center/sub-users/', payload),
  detail:       (pk)              => api.get(`/auth/print-center/sub-users/${pk}/`),
  update:       (pk, payload)     => api.patch(`/auth/print-center/sub-users/${pk}/`, payload),
  remove:       (pk)              => api.delete(`/auth/print-center/sub-users/${pk}/`),
  toggleActive: (pk)              => api.post(`/auth/print-center/sub-users/${pk}/toggle-active/`),
  addBalance:   (pk, payload)     => api.post(`/auth/print-center/sub-users/${pk}/add-balance/`, payload),
  transactions: (pk, params)      => api.get(`/auth/print-center/sub-users/${pk}/transactions/`, { params }),
}

// ── Team member management (Sub-user) ────────────────────────────────────────

export const teamMembersApi = {
  list:      (params)      => api.get('/auth/my/team-members/', { params }),
  create:    (payload)     => api.post('/auth/my/team-members/', payload),
  update:    (pk, payload) => api.patch(`/auth/my/team-members/${pk}/`, payload),
  setStores: (pk, storeIds) => api.patch(`/auth/my/team-members/${pk}/stores/`, { store_ids: storeIds }),
}

// ── Team member management (Print Center) ────────────────────────────────────

export const pcTeamMembersApi = {
  list:   (params)      => api.get('/auth/my/pc-team-members/', { params }),
  create: (payload)     => api.post('/auth/my/pc-team-members/', payload),
  update: (pk, payload) => api.patch(`/auth/my/pc-team-members/${pk}/`, payload),
}

// ── Catalog ───────────────────────────────────────────────────────────────────

export const catalogApi = {
  // Platform catalog
  categories:   ()       => api.get('/catalog/categories/'),
  brands:       ()       => api.get('/catalog/brands/'),
  products:     (params) => api.get('/catalog/platform-products/', { params }),
  product:      (id)     => api.get(`/catalog/platform-products/${id}/`),
  adoptProduct: (id, payload) => api.post(`/catalog/platform-products/${id}/adopt/`, payload),

  // Print center catalog management
  myCatalog:        (params)           => api.get('/catalog/my-catalog/', { params }),
  myCatalogProduct: (pk)               => api.get(`/catalog/my-catalog/${pk}/`),
  createProduct:    (payload)          => api.post('/catalog/my-catalog/create/', payload),
  updateProduct:    (pk, payload)      => api.patch(`/catalog/my-catalog/${pk}/`, payload),
  deleteProduct:    (pk)               => api.delete(`/catalog/my-catalog/${pk}/`),
  createVariant:    (pk, payload)      => api.post(`/catalog/my-catalog/${pk}/variants/`, payload),
  updateVariant:    (pk, vpk, payload) => api.patch(`/catalog/my-catalog/${pk}/variants/${vpk}/`, payload),
  deleteVariant:    (pk, vpk)          => api.delete(`/catalog/my-catalog/${pk}/variants/${vpk}/`),

  // Per-size package dimensions (one entry per product size, shared across colors)
  sizeDims:         (pk)                  => api.get(`/catalog/my-catalog/${pk}/size-dims/`),
  createSizeDims:   (pk, payload)         => api.post(`/catalog/my-catalog/${pk}/size-dims/`, payload),
  updateSizeDims:   (pk, sdPk, payload)   => api.patch(`/catalog/my-catalog/${pk}/size-dims/${sdPk}/`, payload),

  // Size dimension rules (quantity-based overrides)
  dimRules:         (pk, sdPk)             => api.get(`/catalog/my-catalog/${pk}/size-dims/${sdPk}/rules/`),
  createDimRule:    (pk, sdPk, payload)    => api.post(`/catalog/my-catalog/${pk}/size-dims/${sdPk}/rules/`, payload),
  deleteDimRule:    (pk, sdPk, rulePk)     => api.delete(`/catalog/my-catalog/${pk}/size-dims/${sdPk}/rules/${rulePk}/`),

  // Print areas
  createPrintArea:  (pk, payload)         => api.post(`/catalog/my-catalog/${pk}/print-areas/`, payload),
  updatePrintArea:  (pk, areaPk, payload) => api.patch(`/catalog/my-catalog/${pk}/print-areas/${areaPk}/`, payload),
  deletePrintArea:  (pk, areaPk)          => api.delete(`/catalog/my-catalog/${pk}/print-areas/${areaPk}/`),

  // Print area size specs (size × print area dimension grid)
  printAreaDims:    (pk)          => api.get(`/catalog/my-catalog/${pk}/print-area-dims/`),
  savePrintAreaDims:(pk, data)    => api.post(`/catalog/my-catalog/${pk}/print-area-dims/`, data),

  // Sub-user: read-only view of print center catalog
  subCatalog:              (params)        => api.get('/catalog/sub-catalog/', { params }),
  subCatalogProduct:       (pk)            => api.get(`/catalog/sub-catalog/${pk}/`),
  exportCatalog:           ()              => api.get('/catalog/sub-catalog/export/', { responseType: 'blob' }),
  exportQuoteCatalog:      ()              => api.get('/catalog/my-catalog/quote-export/', { responseType: 'blob' }),
  colorClassification:     (pk)            => api.get(`/catalog/sub-catalog/${pk}/color-classification/`),
  setColorClassification:  (pk, payload)   => api.put(`/catalog/sub-catalog/${pk}/color-classification/`, payload),
}

// ── Orders ────────────────────────────────────────────────────────────────────

export const ordersApi = {
  list:            (params)                  => api.get('/orders/', { params }),
  ids:             (params)                  => api.get('/orders/ids/', { params }),
  tabCounts:       (params)                  => api.get('/orders/tab-counts/', { params }),
  activityLog:     (search)                  => api.get('/orders/activity-log/', { params: { search } }),
  pcUpdateAddress: (id, payload)             => api.patch(`/orders/${id}/pc-address/`, payload),
  readyForPrintSummary: (params)             => api.get('/orders/ready-for-print-summary/', { params }),
  detail:          (id)                      => api.get(`/orders/${id}/`),
  updateAddress:   (id, payload)             => api.patch(`/orders/${id}/address/`, payload),
  match:           (id, items)               => api.post(`/orders/${id}/match/`, items),
  autoMatch:       (id)                      => api.post(`/orders/${id}/auto-match/`),
  reapplyShippingSettings: ()                => api.post('/orders/reapply-shipping-settings/'),
  updatePersonalization: (id, itemPk, text) => api.patch(
    `/orders/${id}/items/${itemPk}/personalization/`,
    { personalization: text },
  ),
  updateQuantity:  (id, itemPk, quantity)    => api.patch(
    `/orders/${id}/items/${itemPk}/quantity/`,
    { quantity },
  ),
  addItem:         (id, payload)             => api.post(`/orders/${id}/items/`, payload),
  cloneItem:       (id, itemPk)               => api.post(`/orders/${id}/items/${itemPk}/clone/`),
  deleteItem:      (id, itemPk)               => api.delete(`/orders/${id}/items/${itemPk}/`),
  updateSku:       (id, itemPk, sku)          => api.patch(`/orders/${id}/items/${itemPk}/sku/`, { sku }),
  uploadItemImage: (id, itemPk, formData)    => api.post(
    `/orders/${id}/items/${itemPk}/image/`,
    formData,
    { headers: { 'Content-Type': 'multipart/form-data' } },
  ),
  uploadDesign:    (id, itemPk, formData)    => api.post(
    `/orders/${id}/items/${itemPk}/design/`,
    formData,
    { headers: { 'Content-Type': 'multipart/form-data' } },
  ),
  setDesignFree:   (id, itemPk, value)       => api.patch(
    `/orders/${id}/items/${itemPk}/design-free/`,
    { is_design_free: value },
  ),
  listDesigns:     (id, itemPk)              => api.get(`/orders/${id}/items/${itemPk}/designs/`),
  getDesignSize:   (id, itemPk, printAreaName) => api.get(
    `/orders/${id}/items/${itemPk}/design-size/`, { params: { print_area_name: printAreaName } },
  ),
  setDesignSize:   (id, itemPk, payload)      => api.patch(`/orders/${id}/items/${itemPk}/design-size/`, payload),
  deleteDesign:        (id, itemPk, designPk)     => api.delete(`/orders/${id}/items/${itemPk}/design/${designPk}/`),
  deleteLibraryDesign: (id, itemPk, skuDesignPk) => api.delete(`/orders/${id}/items/${itemPk}/library-design/${skuDesignPk}/`),
  uploadLabel:     (id, formData)            => api.post(
    `/orders/${id}/upload-label/`,
    formData,
    { headers: { 'Content-Type': 'multipart/form-data' } },
  ),
  labelPreview:    (id)                      => api.get(`/orders/${id}/label-preview/`, { responseType: 'blob' }),
  removeLabel:     (id)                      => api.delete(`/orders/${id}/label/`),
  selectShipping:  (id, payload)             => api.post(`/orders/${id}/select-shipping/`, payload),
  sendToPrint:     (id)                      => api.post(`/orders/${id}/send-to-print/`),
  recall:          (id)                      => api.post(`/orders/${id}/recall/`),
  cancel:          (id)                      => api.post(`/orders/${id}/cancel/`),
  voidLabel:       (id)                      => api.post(`/orders/${id}/void-label/`),
  buyLabel:        (id)                      => api.post(`/orders/${id}/buy-label/`),
  markClaimed:     (id)                      => api.post(`/orders/${id}/mark-claimed/`),
  markVoided:      (id)                      => api.post(`/orders/${id}/mark-voided/`),
  clearShipmentResolution: (id)              => api.post(`/orders/${id}/clear-shipment-resolution/`),
  hide:            (id)                      => api.post(`/orders/${id}/hide/`),
  setShippingOverride: (id, payload)         => api.patch(`/orders/${id}/shipping-override/`, payload),
  setShippingCategory: (id, category, extra = {}) => api.patch(`/orders/${id}/shipping-category/`, { category, ...extra }),
  triggerRateReselect: (id)                  => api.post(`/orders/${id}/trigger-rate-reselect/`),
  updateNotes:         (id, payload)         => api.patch(`/orders/${id}/notes/`, payload),
  resyncShipstation:   (id)                  => api.post(`/orders/${id}/resync-shipstation/`),
  setTag:              (id, tagId)           => api.patch(`/orders/${id}/tag/`, { tag_id: tagId }),

  // Order tags
  listTags:            ()                    => api.get('/orders/tags/'),
  createTag:           (payload)             => api.post('/orders/tags/', payload),
  updateTag:           (id, payload)         => api.patch(`/orders/tags/${id}/`, payload),
  deleteTag:           (id)                  => api.delete(`/orders/tags/${id}/`),

  // PC-side attention tag (separate from the sub-user's own tag above)
  setAttentionTag:     (id, tagId)           => api.patch(`/orders/${id}/attention-tag/`, { tag_id: tagId }),
  retryShipstationNotify: (id)               => api.post(`/orders/${id}/retry-shipstation-notify/`),

  // Product mappings
  mappings:        (params)                  => api.get('/orders/mappings/', { params }),
  mappingCount:    ()                        => api.get('/orders/mappings/count/'),
  mappingChangeLog: (params)                 => api.get('/orders/mappings/changelog/', { params }),
  updateMapping:   (pk, data)                => api.patch(`/orders/mappings/${pk}/`, data),
  deleteMapping:   (pk)                      => api.delete(`/orders/mappings/${pk}/`),
  exportSavedMappings:             (storeId) => api.get('/orders/mappings/export/', { params: { store_id: storeId }, responseType: 'blob' }),
  uploadMappings:  (formData)                => api.post(
    '/orders/mappings/upload/',
    formData,
    { headers: { 'Content-Type': 'multipart/form-data' } },
  ),


  // Print center
  productionQueue:    (params)               => api.get('/orders/production-queue/', { params }),
  productBreakdown:   (params)               => api.get('/orders/product-breakdown/', { params }),
  productBreakdownPdf: (params)              => api.get('/orders/product-breakdown/pdf/', { params, responseType: 'blob' }),
  productStats:       (params)               => api.get('/orders/product-stats/', { params }),
}

// ── Designs ───────────────────────────────────────────────────────────────────

export const designsApi = {
  skuList:      (params)    => api.get('/designs/sku/', { params }),
  skuGroups:    (params)    => api.get('/designs/sku/groups/', { params }),
  skuCreate:    (formData)  => api.post('/designs/sku/', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
  skuDetail:    (pk)        => api.get(`/designs/sku/${pk}/`),
  skuUpdate:    (pk, data)  => api.patch(`/designs/sku/${pk}/`, data),
  skuDelete:    (pk)        => api.delete(`/designs/sku/${pk}/`),
  skuDeleteGroup: (params)  => api.delete('/designs/sku/', { params }),

}

// ── Core ──────────────────────────────────────────────────────────────────────

export const coreApi = {
  banner: () => api.get('/core/banner/'),
  inkColors:       ()          => api.get('/core/ink-colors/'),
  createInkColor:  (payload)   => api.post('/core/ink-colors/', payload),
  updateInkColor:  (pk, payload) => api.patch(`/core/ink-colors/${pk}/`, payload),
  deleteInkColor:  (pk)        => api.delete(`/core/ink-colors/${pk}/`),
}

// ── Finance ───────────────────────────────────────────────────────────────────

export const financeApi = {
  // Sub-user (own)
  mySummary:      (params)  => api.get('/finance/my/summary/', { params }),
  myTransactions: (params)  => api.get('/finance/my/transactions/', { params }),
  myDownload:     (params)  => api.get('/finance/my/download/', { params, responseType: 'blob' }),
  myInvoices:     (params)  => api.get('/finance/my/invoices/', { params }),
  myFilterOptions: (params) => api.get('/finance/my/transactions/filter-options/', { params }),

  // Print center (all sub-users)
  overview:              ()            => api.get('/finance/overview/'),
  subUserSummary:        (pk)          => api.get(`/finance/sub-users/${pk}/summary/`),
  subUserTransactions:   (pk, params)  => api.get(`/finance/sub-users/${pk}/transactions/`, { params }),
  subUserDownload:       (pk, params)  => api.get(`/finance/sub-users/${pk}/download/`, { params, responseType: 'blob' }),

  // Print center (own finance — combined across all sub-users, or ?sub_user=)
  pcSummary:       (params) => api.get('/finance/pc/summary/', { params }),
  pcTransactions:  (params) => api.get('/finance/pc/transactions/', { params }),
  pcDownload:      (params) => api.get('/finance/pc/download/', { params, responseType: 'blob' }),
  pcFilterOptions: (params) => api.get('/finance/pc/transactions/filter-options/', { params }),
  pcInvoices:     (params) => api.get('/auth/print-center/invoices/', { params }),

  // Print center — its sub-users' invoices (view + act)
  pcSubUserInvoices:      (params)                 => api.get('/finance/pc/sub-user-invoices/', { params }),
  updateSubUserInvoice:   (subUserId, invoiceId, payload) =>
    api.patch(`/finance/sub-users/${subUserId}/invoices/${invoiceId}/`, payload),
}

// ── Shipping ──────────────────────────────────────────────────────────────────

export const shippingApi = {
  // ShipStation accounts (print center)
  accounts:       ()          => api.get('/shipping/accounts/'),
  createAccount:  (payload)   => api.post('/shipping/accounts/', payload),
  updateAccount:  (pk, data)  => api.patch(`/shipping/accounts/${pk}/`, data),
  deleteAccount:  (pk)        => api.delete(`/shipping/accounts/${pk}/`),
  syncAccount:        (pk) => api.post(`/shipping/accounts/${pk}/sync/`),
  registerWebhooks:   (pk) => api.post(`/shipping/accounts/${pk}/register-webhooks/`),

  // Stores (print center + sub-user)
  stores:         (params)           => api.get('/shipping/stores/', { params }),
  stats:          (params)           => api.get('/shipping/stats/', { params }),
  updateStore:    (pk, payload)      => api.patch(`/shipping/stores/${pk}/`, payload),
  assignStore:    (pk, subUserIds)   => api.post(`/shipping/stores/${pk}/assign/`, { sub_user_ids: subUserIds }),
  syncStore:      (pk)               => api.post(`/shipping/stores/${pk}/sync/`),
  syncStoreShipFrom: (pk)            => api.post(`/shipping/stores/${pk}/sync-ship-from/`),
  syncMyStores:   ()                 => api.post('/shipping/stores/sync-mine/'),

  // PC shipping settings (ship-from address)
  pcShippingSettings:       ()        => api.get('/auth/print-center/shipping-settings/'),
  updatePcShippingSettings: (payload) => api.patch('/auth/print-center/shipping-settings/', payload),

  // Rates (sub-user)
  rates:          (payload)          => api.post('/shipping/rates/', payload),

  // Label provider accounts (print center enables/disables label-purchase sources)
  labelProviders:        ()          => api.get('/shipping/label-providers/'),
  createLabelProvider:   (payload)   => api.post('/shipping/label-providers/', payload),
  updateLabelProvider:   (pk, data)  => api.patch(`/shipping/label-providers/${pk}/`, data),
  deleteLabelProvider:   (pk)        => api.delete(`/shipping/label-providers/${pk}/`),

  // Shipping service options (print center configures per category)
  serviceOptions:        ()          => api.get('/shipping/service-options/'),
  createServiceOption:   (payload)   => api.post('/shipping/service-options/', payload),
  updateServiceOption:   (pk, data)  => api.patch(`/shipping/service-options/${pk}/`, data),
  deleteServiceOption:   (pk)        => api.delete(`/shipping/service-options/${pk}/`),

  // Fixed shipping rates (flat price table, used when pricing_mode === 'fixed')
  fixedRates:            ()          => api.get('/shipping/fixed-rates/'),
  createFixedRate:       (payload)   => api.post('/shipping/fixed-rates/', payload),
  updateFixedRate:       (pk, data)  => api.patch(`/shipping/fixed-rates/${pk}/`, data),
  deleteFixedRate:       (pk)        => api.delete(`/shipping/fixed-rates/${pk}/`),

  // Category box rules (fixed box size by category + weight bracket)
  categoryBoxRules:       ()          => api.get('/shipping/category-box-rules/'),
  createCategoryBoxRule:  (payload)   => api.post('/shipping/category-box-rules/', payload),
  updateCategoryBoxRule:  (pk, data)  => api.patch(`/shipping/category-box-rules/${pk}/`, data),
  deleteCategoryBoxRule:  (pk)        => api.delete(`/shipping/category-box-rules/${pk}/`),

  // Shipping service defaults (sub-user picks default per category)
  myServiceOptions:      ()          => api.get('/shipping/service-options/mine/'),
  myServiceDefaults:     ()          => api.get('/shipping/service-defaults/'),
  setMyServiceDefault:   (payload)   => api.put('/shipping/service-defaults/', payload),
  myValueOverrides:      ()          => api.get('/shipping/value-overrides/mine/'),
  createValueOverride:   (payload)   => api.post('/shipping/value-overrides/mine/', payload),
  updateValueOverride:   (id, payload) => api.patch(`/shipping/value-overrides/mine/${id}/`, payload),
  deleteValueOverride:   (id)        => api.delete(`/shipping/value-overrides/mine/${id}/`),
}

// ── Production ────────────────────────────────────────────────────────────────

export const productionApi = {
  batches:      ()          => api.get('/production/batches/'),
  createBatch:  (payload)   => api.post('/production/batches/', payload),
  getBatchDefaults:  ()        => api.get('/production/batches/defaults/'),
  saveBatchDefaults: (payload) => api.patch('/production/batches/defaults/', payload),
  batch:        (pk)        => api.get(`/production/batches/${pk}/`),
  completeBatch:(pk)        => api.patch(`/production/batches/${pk}/`, { status: 'completed' }),
  preflight:    (payload)   => api.post('/production/batches/preflight/', payload),
  batchAction:  (pk, action, payload = {})          => api.post(`/production/batches/${pk}/${action}/`, payload),
  orderAction:  (pk, orderId, action, payload = {}) => api.post(`/production/batches/${pk}/orders/${orderId}/${action}/`, payload),
  replaceDesign: (pk, orderId, formData) => api.post(
    `/production/batches/${pk}/orders/${orderId}/replace-design/`, formData,
    { headers: { 'Content-Type': 'multipart/form-data' } },
  ),
  downloadAll:  (pk)        => api.get(`/production/batches/${pk}/download-all/`, { responseType: 'blob' }),

  // Attention tags (PC-side, separate from the sub-user's own OrderTag)
  listAttentionTags:   ()           => api.get('/production/attention-tags/'),
  createAttentionTag:  (payload)    => api.post('/production/attention-tags/', payload),
  updateAttentionTag:  (id, payload) => api.patch(`/production/attention-tags/${id}/`, payload),
  deleteAttentionTag:  (id)         => api.delete(`/production/attention-tags/${id}/`),
}

// ── Reship Requests ──────────────────────────────────────────────────────────

export const reshipApi = {
  list:    (params)   => api.get('/reship/', { params }),
  get:     (pk)         => api.get(`/reship/${pk}/`),
  create:  (formData)  => api.post('/reship/create/', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
  approve: (pk)         => api.post(`/reship/${pk}/approve/`),
  reject:  (pk, note)   => api.post(`/reship/${pk}/reject/`, { note }),
  retryPush: (pk)       => api.post(`/reship/${pk}/retry-push/`),
}

// ── Support ───────────────────────────────────────────────────────────────────

export const supportApi = {
  list:    (params)     => api.get('/support/', { params }),
  get:     (pk)          => api.get(`/support/${pk}/`),
  create:  (formData)   => api.post('/support/create/', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
  reply:   (pk, formData) => api.post(`/support/${pk}/reply/`, formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
  resolve: (pk)          => api.post(`/support/${pk}/resolve/`),
  reopen:  (pk)          => api.post(`/support/${pk}/reopen/`),
  remove:  (pk)          => api.delete(`/support/${pk}/delete/`),
}

// ── Notifications ────────────────────────────────────────────────────────────

export const notificationsApi = {
  list:         (params) => api.get('/auth/notifications/', { params }),
  unreadCount:  ()        => api.get('/auth/notifications/unread-count/'),
  markRead:     (pk)      => api.patch(`/auth/notifications/${pk}/`, { is_read: true }),
  markAllRead:  ()        => api.post('/auth/notifications/mark-all-read/'),
}

// ── Announcements ────────────────────────────────────────────────────────────

export const announcementsApi = {
  list:      ()        => api.get('/auth/print-center/announcements/'),
  create:    (payload)  => api.post('/auth/print-center/announcements/', payload),
  stop:      (pk)       => api.post(`/auth/print-center/announcements/${pk}/stop/`),
  delete:    (pk)       => api.delete(`/auth/print-center/announcements/${pk}/`),
  myPending: ()         => api.get('/auth/my/announcements/pending/'),
  myList:    ()         => api.get('/auth/my/announcements/'),
  dismiss:   (pk)        => api.post(`/auth/my/announcements/${pk}/dismiss/`),
}

// ── Canva (order-item personalization autofill) ──────────────────────────────

export const canvaApi = {
  connection:       ()           => api.get('/canva/connection/'),
  disconnect:       ()           => api.delete('/canva/connection/'),
  oauthStart:       ()           => api.get('/canva/oauth/start/'),
  mappings:         ()           => api.get('/canva/design-mappings/'),
  createMapping:    (payload)    => api.post('/canva/design-mappings/', payload),
  updateMapping:    (pk, payload) => api.patch(`/canva/design-mappings/${pk}/`, payload),
  deleteMapping:    (pk)         => api.delete(`/canva/design-mappings/${pk}/`),
  parsePersonalization: (text)   => api.post('/canva/parse-personalization/', { text }),
  generatePreview:  (orderId, itemId, payload) =>
    api.post(`/canva/orders/${orderId}/items/${itemId}/generate-preview/`, payload),
}

export const customDesignApi = {
  templates:        ()               => api.get('/custom-design/templates/'),
  createTemplate:   (formData)        => api.post('/custom-design/templates/', formData,
    { headers: { 'Content-Type': 'multipart/form-data' } }),
  updateTemplate:   (pk, formData)    => api.patch(`/custom-design/templates/${pk}/`, formData,
    { headers: { 'Content-Type': 'multipart/form-data' } }),
  deleteTemplate:   (pk)              => api.delete(`/custom-design/templates/${pk}/`),
  previewTemplate:  (pk, text)        => api.post(`/custom-design/templates/${pk}/preview/`, { text }),
  parsePersonalization: (text)        => api.post('/custom-design/parse-personalization/', { text }),
  historicalExamples: (skus)         => api.get(`/custom-design/historical-examples/?${
    (Array.isArray(skus) ? skus : [skus]).map(s => `sku=${encodeURIComponent(s)}`).join('&')
  }`),
  generatePreview:  (orderId, itemId, payload) =>
    api.post(`/custom-design/orders/${orderId}/items/${itemId}/generate-preview/`, payload),
}
