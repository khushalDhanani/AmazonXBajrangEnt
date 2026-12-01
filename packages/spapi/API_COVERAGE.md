# SP-API coverage

Every Selling Partner API Amazon publishes, and which ones this project calls. Checked 2026-12-01 against the official docs (sources at the end). Re-check the docs before relying on a version: Amazon adds and removes APIs often.

"Used" means `packages/spapi/src/client.ts` calls the API and a worker sync job uses that call. The LWA token endpoint (`token-client.ts`) is authentication, not an SP-API, so it is not counted.

## Summary

- APIs published: 61.
- APIs used by this project: 5 (Catalog Items, Finances, Listings Items, Orders, Reports).

## What the project calls

| API            | Version     | Operations                                                        | Called from                                                                                                                                               |
| -------------- | ----------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Orders         | v2026-01-01 | `searchOrders`, `getOrder`                                        | `client.ts:299`, `client.ts:334`; worker `orders-sync.ts`, `orders-backfill.ts`                                                                           |
| Finances       | v2024-06-19 | `listTransactions` (by `ORDER_ID`), `listSummary`, `listBalances` | `client.ts:370`, `client.ts:411`, `client.ts:451`; worker `finances-sync.ts`, `finance-summary-sync.ts`, `finance-balances-sync.ts`, `orders-backfill.ts` |
| Listings Items | v2021-08-01 | `searchListingsItems`                                             | `client.ts:476`; worker `listings-sync.ts`                                                                                                                |
| Catalog Items  | v2022-04-01 | `getCatalogItem`                                                  | `client.ts:529`; worker `catalog-sync.ts`                                                                                                                 |
| Reports        | v2021-06-30 | `createReport`, `getReport`, `getReportDocument`                  | `client.ts:555-578`; worker `returns-reports/run.ts`, `orders-backfill.ts`                                                                                |

Report types requested (`reports.ts`): `GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE`, `GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA`, plus optional `GET_XML_RETURNS_DATA_BY_RETURN_DATE`, `GET_XML_MFN_PRIME_RETURNS_REPORT`, `GET_CSV_MFN_PRIME_RETURNS_REPORT`, `GET_XML_MFN_SKU_RETURN_ATTRIBUTES_REPORT`, `GET_FLAT_FILE_MFN_SKU_RETURN_ATTRIBUTES_REPORT`, `GET_FBA_FULFILLMENT_CUSTOMER_SHIPMENT_REPLACEMENT_DATA` and `GET_FBA_REIMBURSEMENTS_DATA`.

## Not implemented

Operation lists come from the API Reference sections in llms.txt (checked 2026-12-01).

Operations missing from the 5 APIs the project uses:

| API                        | Implemented                                       | Not implemented                                                                                                         |
| -------------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Orders v2026-01-01         | `searchOrders`, `getOrder`                        | None                                                                                                                    |
| Finances v2024-06-19       | `listTransactions`, `listSummary`, `listBalances` | None                                                                                                                    |
| Listings Items v2021-08-01 | `searchListingsItems`                             | `getListingsItem`, `putListingsItem`, `patchListingsItem`, `deleteListingsItem`                                         |
| Catalog Items v2022-04-01  | `getCatalogItem`                                  | `searchCatalogItems`                                                                                                    |
| Reports v2021-06-30        | `createReport`, `getReport`, `getReportDocument`  | `getReports`, `cancelReport`, `getReportSchedules`, `getReportSchedule`, `createReportSchedule`, `cancelReportSchedule` |

APIs not used at all (56):

- Seller APIs (41): A+ Content Management, Action Items, Action Plans, Amazon Warehousing and Distribution, App Integrations, Application Management, Customer Feedback, Data Kiosk, Easy Ship, External Fulfillment Inventory, External Fulfillment Location, External Fulfillment Returns, External Fulfillment Shipping, FBA Inbound Eligibility, FBA Inventory, Feeds, Fulfillment Inbound, Fulfillment Outbound, Listings Restrictions, Merchant Fulfillment, Messaging, Messaging Automations, Notifications, Product Fees, Product Pricing, Product Type Definitions, Promotions, Replenishment, Sales, Seller Wallet, Sellers, Services, Shipping, Solicitations, Supply Sources, Support, Tokens, Tracking, Transfers, Uploads, Vehicles. India availability is below.
- Brazil only (3): Delivery By Amazon, Invoices (Brazil Only), Shipment Invoicing.
- Vendor only (12): Finance Remittance, Invoices v2026-06-25 and the 10 Vendor and Vendor Direct Fulfillment APIs.

### India availability of the 41 unused seller APIs

Checked 2026-12-01 against each API's overview page and OpenAPI model, docs only (no Amazon calls). The India store uses the EU endpoint (`sellingpartnerapi-eu.amazon.com`, per the SP-API endpoints page), so an API listed for the EU region can be called for India, but that alone does not prove the India store supports it.

- Yes, the docs say so (5):
  - FBA Inventory: "available in all marketplaces".
  - Support: "available in all Amazon stores".
  - Fulfillment Inbound v2024-03-20: has fields "only used for the India (IN - A21TJRUUN4KGV) marketplace".
  - Fulfillment Outbound v2026-07-04: `PRIORITY` shipping "only available in Canada, India, and Mexico"; payment information "only available in India".
  - Shipping v2: has an "India Amazon shipping business" value.
- No, the docs list stores without India (5):
  - Amazon Warehousing and Distribution: US store.
  - Customer Feedback: United States, United Kingdom, France, Italy, Germany, Spain, Japan.
  - Tracking: United States only.
  - Transfers: DE, FR, IT, ES, SE, NL, PL and BE.
  - External Fulfillment Location: sandbox only.
- Not stated (31): the docs give regions only (NA, EU, FE, or EU), never a store list. A+ Content Management, Action Items, Action Plans (NA, EU), App Integrations, Application Management, Data Kiosk ("available globally in all SP-API Regions"), Easy Ship, External Fulfillment Inventory, External Fulfillment Returns, External Fulfillment Shipping, FBA Inbound Eligibility, Feeds, Listings Restrictions, Merchant Fulfillment, Messaging, Messaging Automations, Notifications, Product Fees, Product Pricing, Product Type Definitions, Promotions, Replenishment ("wherever Amazon Subscribe & Save is live"), Sales, Seller Wallet, Sellers, Services, Solicitations, Supply Sources, Tokens, Uploads, Vehicles (EU). Easy Ship, External Fulfillment Inventory and External Fulfillment Shipping use the India marketplace ID in their model examples; an example is not a support statement.

## All APIs

Sellers and Vendors come from the Models page. Category is our own grouping. "Not stated" means the docs do not say.

| #   | API                                         | Current version | Legacy versions | Sellers                | Vendors    | Category             | Purpose                                                                    | Used    |
| --- | ------------------------------------------- | --------------- | --------------- | ---------------------- | ---------- | -------------------- | -------------------------------------------------------------------------- | ------- |
| 1   | A+ Content Management                       | v2020-11-01     | None            | Y                      | Y          | Catalog & Listings   | Create and edit A+ Content                                                 | No      |
| 2   | Action Items                                | v2026-06-01     | None            | Y                      | N          | Other                | List, get and dismiss recommendations, issues and tasks                    | No      |
| 3   | Action Plans                                | v2026-06-01     | None            | Y                      | N          | Other                | Create and run action plans from templates                                 | No      |
| 4   | Amazon Warehousing and Distribution         | v2024-05-09     | None            | Y                      | N          | FBA / Inbound        | Inbound, outbound and replenishment orders, shipments and inventory in AWD | No      |
| 5   | App Integrations                            | v2024-04-01     | None            | Y                      | N          | Notifications & Auth | Send notifications shown in Seller Central                                 | No      |
| 6   | Application Management                      | v2023-11-30     | None            | Y                      | Y          | Notifications & Auth | Rotate an app's client secret                                              | No      |
| 7   | Catalog Items                               | v2022-04-01     | v0, v2020-12-01 | Y                      | Y          | Catalog & Listings   | Read Amazon catalog data                                                   | **Yes** |
| 8   | Customer Feedback                           | v2024-06-01     | None            | Y                      | Y          | Messaging & Customer | Insights from customer reviews and returns                                 | No      |
| 9   | Data Kiosk                                  | v2023-11-15     | None            | Y                      | Y          | Reports & Data       | GraphQL queries over data schemas                                          | No      |
| 10  | Delivery By Amazon                          | v2022-07-01     | None            | Y (Brazil, restricted) | N          | Orders & Fulfillment | Submit invoices and get invoice status                                     | No      |
| 11  | Easy Ship                                   | v2022-03-23     | None            | Y                      | N          | Orders & Fulfillment | Manage and ship Easy Ship orders                                           | No      |
| 12  | External Fulfillment Inventory              | v2024-09-11     | None            | Y                      | N          | Orders & Fulfillment | Read and update inventory per SKU and location                             | No      |
| 13  | External Fulfillment Location               | v2026-07-30     | None            | Not stated             | Not stated | Orders & Fulfillment | Sandbox locations for testing External Fulfillment                         | No      |
| 14  | External Fulfillment Returns                | v2024-09-11     | None            | Y                      | N          | Orders & Fulfillment | Get return items                                                           | No      |
| 15  | External Fulfillment Shipping               | v2024-09-11     | None            | Y                      | N          | Orders & Fulfillment | Process orders: shipments, packages, labels                                | No      |
| 16  | FBA Inbound Eligibility                     | v1              | None            | Y                      | N          | FBA / Inbound        | Check an item's eligibility before shipping to an FC                       | No      |
| 17  | FBA Inventory                               | v1              | None            | Y                      | N          | FBA / Inbound        | FBA inventory availability                                                 | No      |
| 18  | Feeds                                       | v2021-06-30     | None            | Y                      | Y          | Reports & Data       | Upload data to manage a business                                           | No      |
| 19  | Finance Remittance                          | v2026-03-17     | None            | N                      | Y          | Finance & Payments   | Vendor payment remittance data                                             | No      |
| 20  | Finances                                    | v2024-06-19     | v0              | Y                      | N          | Finance & Payments   | Financial transactions and events                                          | **Yes** |
| 21  | Fulfillment Inbound                         | v2024-03-20     | v0              | Y                      | N          | FBA / Inbound        | Create and update inbound shipments                                        | No      |
| 22  | Fulfillment Outbound                        | v2026-07-04     | v2020-07-01     | Y                      | N          | Orders & Fulfillment | Multi-Channel Fulfillment orders                                           | No      |
| 23  | Invoices                                    | v2026-06-25     | None            | N                      | Y          | Finance & Payments   | Invoice headers and details, payment status                                | No      |
| 24  | Invoices (Brazil Only)                      | v2024-06-19     | None            | Y                      | N          | Finance & Payments   | Brazilian FBA invoices and exports                                         | No      |
| 25  | Listings Items                              | v2021-08-01     | v2020-09-01     | Y                      | Y          | Catalog & Listings   | Create, read, update and delete listings                                   | **Yes** |
| 26  | Listings Restrictions                       | v2021-08-01     | None            | Y                      | N          | Catalog & Listings   | Check restrictions on listing an item                                      | No      |
| 27  | Merchant Fulfillment                        | v0              | None            | Y                      | N          | Orders & Fulfillment | Buy Shipping for Prime and non-Prime orders                                | No      |
| 28  | Messaging                                   | v1              | None            | Y                      | N          | Messaging & Customer | Send messages to buyers                                                    | No      |
| 29  | Messaging Automations                       | v2026-04-20     | None            | Y                      | N          | Messaging & Customer | Set up automated buyer messaging                                           | No      |
| 30  | Notifications                               | v1              | None            | Y                      | Y          | Notifications & Auth | Subscribe to notifications                                                 | No      |
| 31  | Orders                                      | v2026-01-01     | v0              | Y                      | N          | Orders & Fulfillment | Retrieve order information                                                 | **Yes** |
| 32  | Product Fees                                | v0              | None            | Y                      | N          | Finance & Payments   | Estimated fees for a product                                               | No      |
| 33  | Product Pricing                             | v2022-05-01     | v0              | Y                      | N          | Catalog & Listings   | Pricing and offer information                                              | No      |
| 34  | Product Type Definitions                    | v2020-09-01     | None            | Y                      | Y          | Catalog & Listings   | Attribute requirements per product type                                    | No      |
| 35  | Promotions                                  | v2025-12-01     | None            | Y                      | N          | Other                | Search and get promotions                                                  | No      |
| 36  | Replenishment                               | v2022-11-07     | None            | Y                      | Y          | Other                | Replenishment program metrics and offers                                   | No      |
| 37  | Reports                                     | v2021-06-30     | None            | Y                      | Y          | Reports & Data       | Request and download reports                                               | **Yes** |
| 38  | Sales                                       | v1              | None            | Y                      | N          | Reports & Data       | Sales performance metrics                                                  | No      |
| 39  | Seller Wallet                               | v2024-03-01     | None            | Y                      | N          | Finance & Payments   | Seller Wallet account finances                                             | No      |
| 40  | Sellers                                     | v1              | None            | Y                      | N          | Other                | Seller account and marketplace information                                 | No      |
| 41  | Services                                    | v1              | None            | Y                      | N          | Orders & Fulfillment | Service orders and resources                                               | No      |
| 42  | Shipment Invoicing                          | v0              | None            | Y                      | N          | Finance & Payments   | Invoices for Brazil FBA shipments                                          | No      |
| 43  | Shipping                                    | v2              | v1              | Y                      | N          | Orders & Fulfillment | Rates, labels, cancellation and tracking                                   | No      |
| 44  | Solicitations                               | v1              | None            | Y                      | N          | Messaging & Customer | Send non-critical requests to buyers                                       | No      |
| 45  | Supply Sources                              | v2020-07-01     | None            | Y                      | N          | Orders & Fulfillment | Seller supply-source settings                                              | No      |
| 46  | Support                                     | v2025-02-01     | None            | Y                      | N          | Other                | Support cases and contact history                                          | No      |
| 47  | Tokens                                      | v2021-03-01     | None            | Y                      | Y          | Notifications & Auth | Restricted Data Tokens                                                     | No      |
| 48  | Tracking                                    | v2026-01-30     | None            | Y                      | Y          | Orders & Fulfillment | Shipment tracking                                                          | No      |
| 49  | Transfers                                   | v2024-06-01     | None            | Y                      | N          | Finance & Payments   | Start payouts, get payment instruments                                     | No      |
| 50  | Uploads                                     | v2020-11-01     | None            | Y                      | Y          | Reports & Data       | Upload files for other APIs                                                | No      |
| 51  | Vehicles                                    | v2024-11-01     | None            | Y                      | N          | Other                | Vehicle identifiers                                                        | No      |
| 52  | Vendor Direct Fulfillment Inventory         | v1              | None            | N                      | Y          | Vendor               | Direct Fulfillment (DF) inventory updates                                  | No      |
| 53  | Vendor Direct Fulfillment Orders            | v2021-12-28     | v1              | N                      | Y          | Vendor               | DF order data                                                              | No      |
| 54  | Vendor Direct Fulfillment Payments          | v1              | None            | N                      | Y          | Vendor               | DF invoices and payments                                                   | No      |
| 55  | Vendor Direct Fulfillment Sandbox Test Data | v2021-10-28     | None            | N                      | Y          | Vendor               | DF test data in the sandbox                                                | No      |
| 56  | Vendor Direct Fulfillment Shipping          | v2021-12-28     | v1              | N                      | Y          | Vendor               | DF shipping data                                                           | No      |
| 57  | Vendor Direct Fulfillment Transactions      | v2021-12-28     | v1              | N                      | Y          | Vendor               | DF transaction status                                                      | No      |
| 58  | Vendor Invoices                             | v1              | None            | N                      | Y          | Vendor               | Vendor payment data                                                        | No      |
| 59  | Vendor Orders                               | v1              | None            | N                      | Y          | Vendor               | Vendor order data                                                          | No      |
| 60  | Vendor Shipments                            | v1              | None            | N                      | Y          | Vendor               | Vendor retail shipping data                                                | No      |
| 61  | Vendor Transaction Status                   | v1              | None            | N                      | Y          | Vendor               | Status of asynchronous POST transactions                                   | No      |

## Discrepancies between the docs pages

- Shipping API (v2, legacy v1): on the Models page and in the official OpenAPI models (`shippingV2.json`, `shipping.json`), but not in the API Reference index; llms.txt has only a "Shipping API v1 Reference" docs page.
- External Fulfillment Location v2026-07-30: on the API Reference page and in llms.txt, not on the Models page.
- Delivery by Amazon: the Models page says v2021-12-28 but links to v2022-07-01; the API Reference page and llms.txt say v2022-07-01.
- Catalog Items v0: still on the API Reference page, but the deprecation schedule says all its operations are removed.

## New since 2026-06-01 (release notes)

- 2026-07-29: Invoices v2026-06-25; Fulfillment Outbound v2026-07-04.
- 2026-08-05: Tracking v2026-01-30 (US store).
- 2026-08-26: Promotions v2025-12-01.
- 2026-09-30: Finance Remittance v2026-03-17; Support v2025-02-01.
- 2026-10-28: Action Items v2026-06-01; Action Plans v2026-06-01; Messaging Automations v2026-04-20.

## Upcoming removals

- Orders v0 (`getOrders`, `getOrder`, `getOrderBuyerInfo`, `getOrderAddress`, `getOrderItems`, `getOrderItemsBuyerInfo`): March 27, 2027. This project uses v2026-01-01.
- Finances v0 (`listFinancialEvents`, `listFinancialEventsByGroupId`, `listFinancialEventsByOrderId`): August 27, 2027. This project uses v2024-06-19.

## Sources

- API Reference: https://developer-docs.amazon/sp-api/reference
- Models: https://developer-docs.amazon/sp-api/docs/sp-api-models
- OpenAPI models: https://github.com/amzn/selling-partner-api-models/tree/main/models
- Release notes: https://developer-docs.amazon/sp-api/docs/sp-api-release-notes.md
- Endpoints: https://developer-docs.amazon/sp-api/docs/sp-api-endpoints.md
- Deprecation schedule: https://developer-docs.amazon/sp-api/docs/sp-api-deprecations.md
- Index: https://developer-docs.amazon/llms.txt
