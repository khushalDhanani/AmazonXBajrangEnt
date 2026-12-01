/**
 * SYNTHETIC TEST FIXTURES: NOT REAL AMAZON ORDERS.
 *
 * Invented orders for automated tests only (unit tests and E2E). No real buyer, seller or order
 * data. Amounts, and the negative DISCOUNT sign, are illustrative and not verified Amazon
 * behaviour. Never import this module from application code (lint enforces this); application
 * code shows only data synced from Amazon.
 */
import type { Order, ProceedsBreakdown } from "../orders.js";

const IN_SALES_CHANNEL = {
  channelName: "Amazon.in",
  marketplaceId: "A21TJRUUN4KGV",
  marketplaceName: "Amazon.in",
} as const;

interface FixtureBreakdownAmounts {
  item: string;
  shipping: string;
  tax: string;
  discount: string;
  codFee: string;
}

function fixtureBreakdowns(amounts: FixtureBreakdownAmounts): ProceedsBreakdown[] {
  return [
    { type: "ITEM", monetaryAmount: { amount: amounts.item, currencyCode: "INR" } },
    { type: "SHIPPING", monetaryAmount: { amount: amounts.shipping, currencyCode: "INR" } },
    { type: "TAX", monetaryAmount: { amount: amounts.tax, currencyCode: "INR" } },
    { type: "DISCOUNT", monetaryAmount: { amount: amounts.discount, currencyCode: "INR" } },
    { type: "COD_FEE", monetaryAmount: { amount: amounts.codFee, currencyCode: "INR" } },
  ];
}

const BREAKDOWNS_1000001 = fixtureBreakdowns({
  item: "799.00",
  shipping: "40.00",
  tax: "96.00",
  discount: "-50.00",
  codFee: "20.00",
});
const BREAKDOWNS_1000002 = fixtureBreakdowns({
  item: "1698.00",
  shipping: "60.00",
  tax: "204.00",
  discount: "-100.00",
  codFee: "25.00",
});
const BREAKDOWNS_1000003 = fixtureBreakdowns({
  item: "2499.00",
  shipping: "50.00",
  tax: "300.00",
  discount: "-250.00",
  codFee: "30.00",
});
const BREAKDOWNS_1000006 = fixtureBreakdowns({
  item: "599.00",
  shipping: "40.00",
  tax: "72.00",
  discount: "-30.00",
  codFee: "20.00",
});
const BREAKDOWNS_1000008 = fixtureBreakdowns({
  item: "3499.00",
  shipping: "80.00",
  tax: "420.00",
  discount: "-350.00",
  codFee: "35.00",
});
const BREAKDOWNS_1000010 = fixtureBreakdowns({
  item: "798.00",
  shipping: "40.00",
  tax: "96.00",
  discount: "-40.00",
  codFee: "20.00",
});

export const ORDER_FIXTURES: readonly Order[] = [
  {
    orderId: "408-1000001-1111111",
    createdTime: "2026-11-20T08:15:00.000Z",
    lastUpdatedTime: "2026-11-20T09:00:00.000Z",
    salesChannel: IN_SALES_CHANNEL,
    programs: ["AMAZON_EASY_SHIP"],
    fulfillment: {
      fulfillmentStatus: "UNSHIPPED",
      fulfilledBy: "MERCHANT",
      shipByWindow: {
        earliestDateTime: "2026-11-21T00:00:00.000Z",
        latestDateTime: "2026-11-22T18:29:59.000Z",
      },
    },
    proceeds: { breakdowns: BREAKDOWNS_1000001 },
    orderItems: [
      {
        orderItemId: "item-1000001-1",
        quantityOrdered: 1,
        product: {
          asin: "B0TESTKURT01",
          title: "Women's Cotton Straight Kurti - Blue (M)",
          sellerSku: "KURTI-BL-M",
          price: { unitPrice: { amount: "799.00", currencyCode: "INR" } },
        },
        proceeds: {
          proceedsTotal: { amount: "799.00", currencyCode: "INR" },
          breakdowns: BREAKDOWNS_1000001,
        },
      },
    ],
  },
  {
    orderId: "408-1000002-2222222",
    createdTime: "2026-11-20T10:30:00.000Z",
    lastUpdatedTime: "2026-11-21T14:20:00.000Z",
    salesChannel: IN_SALES_CHANNEL,
    programs: ["AMAZON_EASY_SHIP"],
    fulfillment: {
      fulfillmentStatus: "SHIPPED",
      fulfilledBy: "MERCHANT",
      shipByWindow: { latestDateTime: "2026-11-22T18:29:59.000Z" },
    },
    proceeds: { breakdowns: BREAKDOWNS_1000002 },
    orderItems: [
      {
        orderItemId: "item-1000002-1",
        quantityOrdered: 2,
        product: {
          asin: "B0TESTKURT02",
          title: "Women's Cotton Straight Kurti - Red (L)",
          sellerSku: "KURTI-RD-L",
          price: { unitPrice: { amount: "849.00", currencyCode: "INR" } },
        },
        proceeds: {
          proceedsTotal: { amount: "1698.00", currencyCode: "INR" },
          breakdowns: BREAKDOWNS_1000002,
        },
      },
    ],
    packages: [
      {
        packageReferenceId: "pkg-1000002-1",
        carrier: "ATS",
        trackingNumber: "ATSIN1000002",
        shippingService: "Easy Ship Standard",
        shipTime: "2026-11-21T14:00:00.000Z",
        packageStatus: {
          status: "IN_TRANSIT",
          detailedStatus: "Arrived at Bengaluru Sortation Hub",
        },
      },
    ],
  },
  {
    orderId: "408-1000003-3333333",
    createdTime: "2026-11-21T06:45:00.000Z",
    lastUpdatedTime: "2026-11-24T11:10:00.000Z",
    salesChannel: IN_SALES_CHANNEL,
    programs: ["PRIME"],
    fulfillment: {
      fulfillmentStatus: "SHIPPED",
      fulfilledBy: "AMAZON",
      shipByWindow: { latestDateTime: "2026-11-22T18:29:59.000Z" },
    },
    proceeds: { breakdowns: BREAKDOWNS_1000003 },
    orderItems: [
      {
        orderItemId: "item-1000003-1",
        quantityOrdered: 1,
        product: {
          asin: "B0TESTSARE01",
          title: "Banarasi Silk Saree - Maroon",
          sellerSku: "SAREE-SLK-MR",
          price: { unitPrice: { amount: "2499.00", currencyCode: "INR" } },
        },
        proceeds: {
          proceedsTotal: { amount: "2499.00", currencyCode: "INR" },
          breakdowns: BREAKDOWNS_1000003,
        },
      },
    ],
    packages: [
      {
        packageReferenceId: "pkg-1000003-1",
        carrier: "Amazon Transportation Services",
        trackingNumber: "ATSIN1000003",
        shippingService: "FBA Prime",
        shipTime: "2026-11-21T16:30:00.000Z",
        packageStatus: {
          status: "DELIVERED",
          detailedStatus: "Delivered to recipient",
        },
      },
    ],
  },
  {
    orderId: "408-1000004-4444444",
    createdTime: "2026-11-21T12:00:00.000Z",
    lastUpdatedTime: "2026-11-21T15:00:00.000Z",
    salesChannel: IN_SALES_CHANNEL,
    fulfillment: {
      fulfillmentStatus: "CANCELLED",
      fulfilledBy: "MERCHANT",
    },
    orderItems: [
      {
        orderItemId: "item-1000004-1",
        quantityOrdered: 1,
        product: {
          asin: "B0TESTDUPA01",
          title: "Cotton Chanderi Dupatta - Yellow",
          sellerSku: "DUPATTA-YL-OS",
          price: { unitPrice: { amount: "499.00", currencyCode: "INR" } },
        },
        proceeds: { proceedsTotal: { amount: "0.00", currencyCode: "INR" } },
      },
    ],
  },
  {
    orderId: "408-1000005-5555555",
    createdTime: "2026-11-22T07:20:00.000Z",
    lastUpdatedTime: "2026-11-22T08:00:00.000Z",
    salesChannel: IN_SALES_CHANNEL,
    fulfillment: {
      fulfillmentStatus: "UNSHIPPED",
      fulfilledBy: "MERCHANT",
      shipByWindow: { latestDateTime: "2026-11-24T18:29:59.000Z" },
    },
    orderItems: [
      {
        orderItemId: "item-1000005-1",
        quantityOrdered: 1,
        product: {
          asin: "B0TESTKURT03",
          title: "Women's Anarkali Kurti - Green (S)",
          sellerSku: "KURTI-GR-S",
          price: { unitPrice: { amount: "1199.00", currencyCode: "INR" } },
        },
        proceeds: { proceedsTotal: { amount: "1199.00", currencyCode: "INR" } },
      },
    ],
  },
  {
    orderId: "408-1000006-6666666",
    createdTime: "2026-11-22T14:10:00.000Z",
    lastUpdatedTime: "2026-11-23T09:15:00.000Z",
    salesChannel: IN_SALES_CHANNEL,
    fulfillment: {
      fulfillmentStatus: "SHIPPED",
      fulfilledBy: "MERCHANT",
      shipByWindow: { latestDateTime: "2026-11-24T18:29:59.000Z" },
    },
    proceeds: { breakdowns: BREAKDOWNS_1000006 },
    orderItems: [
      {
        orderItemId: "item-1000006-1",
        quantityOrdered: 1,
        product: {
          asin: "B0TESTPALA01",
          title: "Rayon Palazzo Pants - Navy (M)",
          sellerSku: "PALAZZO-NV-M",
          price: { unitPrice: { amount: "599.00", currencyCode: "INR" } },
        },
        proceeds: {
          proceedsTotal: { amount: "599.00", currencyCode: "INR" },
          breakdowns: BREAKDOWNS_1000006,
        },
      },
    ],
    packages: [
      {
        packageReferenceId: "pkg-1000006-1",
        carrier: "Delhivery",
        trackingNumber: "DLV1000006IN",
        shippingService: "Self Ship Surface",
        shipTime: "2026-11-23T09:00:00.000Z",
        packageStatus: { status: "SHIPPED", detailedStatus: "Picked up by carrier" },
      },
    ],
  },
  {
    orderId: "408-1000007-7777777",
    createdTime: "2026-11-23T09:00:00.000Z",
    lastUpdatedTime: "2026-11-23T09:30:00.000Z",
    salesChannel: IN_SALES_CHANNEL,
    fulfillment: {
      fulfillmentStatus: "UNSHIPPED",
      fulfilledBy: "MERCHANT",
      shipByWindow: { latestDateTime: "2026-11-25T18:29:59.000Z" },
    },
    orderItems: [
      {
        orderItemId: "item-1000007-1",
        quantityOrdered: 3,
        product: {
          asin: "B0TESTKURT01",
          title: "Women's Cotton Straight Kurti - Blue (M)",
          sellerSku: "KURTI-BL-M",
          price: { unitPrice: { amount: "799.00", currencyCode: "INR" } },
        },
        proceeds: { proceedsTotal: { amount: "2397.00", currencyCode: "INR" } },
      },
    ],
  },
  {
    orderId: "408-1000008-8888888",
    createdTime: "2026-11-23T16:40:00.000Z",
    lastUpdatedTime: "2026-11-24T12:00:00.000Z",
    salesChannel: IN_SALES_CHANNEL,
    fulfillment: {
      fulfillmentStatus: "SHIPPED",
      fulfilledBy: "AMAZON",
      shipByWindow: { latestDateTime: "2026-11-25T18:29:59.000Z" },
    },
    proceeds: { breakdowns: BREAKDOWNS_1000008 },
    orderItems: [
      {
        orderItemId: "item-1000008-1",
        quantityOrdered: 1,
        product: {
          asin: "B0TESTLEHG01",
          title: "Festive Embroidered Lehenga Set - Pink (M)",
          sellerSku: "LEHENGA-PK-M",
          price: { unitPrice: { amount: "3499.00", currencyCode: "INR" } },
        },
        proceeds: {
          proceedsTotal: { amount: "3499.00", currencyCode: "INR" },
          breakdowns: BREAKDOWNS_1000008,
        },
      },
    ],
    packages: [
      {
        packageReferenceId: "pkg-1000008-1",
        carrier: "ATS",
        trackingNumber: "ATSIN1000008",
        shippingService: "FBA Standard",
        shipTime: "2026-11-24T11:45:00.000Z",
        packageStatus: { status: "IN_TRANSIT", detailedStatus: "In transit to Mumbai FC" },
      },
    ],
  },
  {
    orderId: "408-1000009-9999999",
    createdTime: "2026-11-24T05:15:00.000Z",
    lastUpdatedTime: "2026-11-24T06:00:00.000Z",
    salesChannel: IN_SALES_CHANNEL,
    fulfillment: {
      fulfillmentStatus: "CANCELLED",
      fulfilledBy: "MERCHANT",
    },
    orderItems: [
      {
        orderItemId: "item-1000009-1",
        quantityOrdered: 1,
        product: {
          asin: "B0TESTKURT04",
          title: "Women's Printed Kurti - Black (XL)",
          sellerSku: "KURTI-BK-XL",
          price: { unitPrice: { amount: "899.00", currencyCode: "INR" } },
        },
        proceeds: { proceedsTotal: { amount: "0.00", currencyCode: "INR" } },
      },
    ],
  },
  {
    orderId: "408-1000010-1010101",
    createdTime: "2026-11-24T11:30:00.000Z",
    lastUpdatedTime: "2026-11-25T10:00:00.000Z",
    salesChannel: IN_SALES_CHANNEL,
    programs: ["AMAZON_EASY_SHIP"],
    fulfillment: {
      fulfillmentStatus: "SHIPPED",
      fulfilledBy: "MERCHANT",
      shipByWindow: { latestDateTime: "2026-11-26T18:29:59.000Z" },
    },
    proceeds: { breakdowns: BREAKDOWNS_1000010 },
    orderItems: [
      {
        orderItemId: "item-1000010-1",
        quantityOrdered: 2,
        product: {
          asin: "B0TESTSTOL01",
          title: "Linen Printed Stole - Beige",
          sellerSku: "STOLE-BG-OS",
          price: { unitPrice: { amount: "399.00", currencyCode: "INR" } },
        },
        proceeds: {
          proceedsTotal: { amount: "798.00", currencyCode: "INR" },
          breakdowns: BREAKDOWNS_1000010,
        },
      },
    ],
    packages: [
      {
        packageReferenceId: "pkg-1000010-1",
        carrier: "Blue Dart",
        trackingNumber: "BD1000010IN",
        shippingService: "Easy Ship Express",
        shipTime: "2026-11-25T09:30:00.000Z",
        packageStatus: { status: "DELIVERED", detailedStatus: "Signed by customer" },
      },
    ],
  },
  {
    orderId: "408-1000011-1111112",
    createdTime: "2026-11-25T08:05:00.000Z",
    lastUpdatedTime: "2026-11-25T08:45:00.000Z",
    salesChannel: IN_SALES_CHANNEL,
    fulfillment: {
      fulfillmentStatus: "UNSHIPPED",
      fulfilledBy: "MERCHANT",
      shipByWindow: { latestDateTime: "2026-11-27T18:29:59.000Z" },
    },
    orderItems: [
      {
        orderItemId: "item-1000011-1",
        quantityOrdered: 1,
        product: {
          asin: "B0TESTKURT05",
          title: "Chikankari Cotton Kurti - White (M)",
          sellerSku: "KURTI-WH-M",
          price: { unitPrice: { amount: "1299.00", currencyCode: "INR" } },
        },
        proceeds: { proceedsTotal: { amount: "1299.00", currencyCode: "INR" } },
      },
    ],
  },
  {
    orderId: "408-1000012-1212121",
    createdTime: "2026-11-26T04:00:00.000Z",
    lastUpdatedTime: "2026-11-26T05:30:00.000Z",
    salesChannel: IN_SALES_CHANNEL,
    fulfillment: {
      fulfillmentStatus: "UNSHIPPED",
      fulfilledBy: "AMAZON",
      shipByWindow: { latestDateTime: "2026-11-28T18:29:59.000Z" },
    },
    orderItems: [
      {
        orderItemId: "item-1000012-1",
        quantityOrdered: 1,
        product: {
          asin: "B0TESTKURT06",
          title: "Rayon A-Line Kurti - Mustard (L)",
          sellerSku: "KURTI-MS-L",
          price: { unitPrice: { amount: "949.00", currencyCode: "INR" } },
        },
        proceeds: { proceedsTotal: { amount: "949.00", currencyCode: "INR" } },
      },
    ],
  },
];

/*
 * SYNTHETIC Finances API v2024-06-19 listTransactions transactions for orders in ORDER_FIXTURES.
 * The shape follows a real response (transaction-level summary breakdowns plus item-level
 * detail); every ID and amount here is invented. Refund transactions use the documented
 * description "Refund Order", but their breakdown types are NOT verified against a real refund.
 * "SyntheticUnknownCharge" is deliberately unknown, to exercise "Other / unclassified".
 */
type FixtureBreakdown = { breakdownType: string; amount: number; breakdowns?: FixtureBreakdown[] };

function toBreakdown(b: FixtureBreakdown): Record<string, unknown> {
  return {
    breakdownType: b.breakdownType,
    breakdownAmount: { currencyCode: "INR", currencyAmount: b.amount },
    ...(b.breakdowns ? { breakdowns: b.breakdowns.map(toBreakdown) } : {}),
  };
}

function fixtureTransaction(input: {
  transactionId: string;
  orderId: string;
  transactionType: string;
  description: string;
  status: string;
  postedDate: string;
  total: number;
  summary: FixtureBreakdown[];
  items: { sku: string; quantity: number; total: number; breakdowns: FixtureBreakdown[] }[];
}): Record<string, unknown> {
  return {
    sellingPartnerMetadata: { accountType: "PAYABLE", marketplaceId: "A21TJRUUN4KGV" },
    relatedIdentifiers: [
      { relatedIdentifierName: "ORDER_ID", relatedIdentifierValue: input.orderId },
      { relatedIdentifierName: "SETTLEMENT_ID", relatedIdentifierValue: "00000000001" },
    ],
    transactionType: input.transactionType,
    transactionId: input.transactionId,
    transactionStatus: input.status,
    description: input.description,
    postedDate: input.postedDate,
    totalAmount: { currencyCode: "INR", currencyAmount: input.total },
    marketplaceDetails: { marketplaceId: "A21TJRUUN4KGV", marketplaceName: "Amazon.in" },
    contexts: [
      {
        contextType: "DeferredContext",
        deferralReason: "DD7",
        maturityDate: "2026-11-30T09:52:05Z",
      },
    ],
    breakdowns: input.summary.map(toBreakdown),
    items: input.items.map((item) => ({
      totalAmount: { currencyCode: "INR", currencyAmount: item.total },
      contexts: [
        {
          contextType: "ProductContext",
          sku: item.sku,
          quantityShipped: item.quantity,
          fulfillmentNetwork: "MFN",
        },
      ],
      breakdowns: item.breakdowns.map(toBreakdown),
    })),
  };
}

const fee = (name: string, base: number, tax: number): FixtureBreakdown => ({
  breakdownType: name,
  amount: Math.round((base + tax) * 100) / 100,
  breakdowns: [
    { breakdownType: "Base", amount: base },
    { breakdownType: "Tax", amount: tax },
  ],
});

function orderPayment(
  id: string,
  orderId: string,
  sku: string,
  quantity: number,
  principal: number,
  tax: number,
  tcs: number,
  total: number,
): Record<string, unknown> {
  return fixtureTransaction({
    transactionId: id,
    orderId,
    transactionType: "Shipment",
    description: "Order Payment",
    status: "DEFERRED",
    postedDate: "2026-11-19T07:37:15Z",
    total,
    summary: [
      {
        breakdownType: "Sales",
        amount: Math.round((principal + tax) * 100) / 100,
        breakdowns: [
          { breakdownType: "ProductCharges", amount: principal },
          { breakdownType: "Tax", amount: tax },
        ],
      },
      {
        breakdownType: "Expenses",
        amount: Math.round((tcs - 56.64) * 100) / 100,
        breakdowns: [
          { breakdownType: "TaxCollectedAtSource", amount: tcs },
          {
            breakdownType: "AmazonFees",
            amount: -56.64,
            breakdowns: [fee("FixedClosingFee", -48, -8.64)],
          },
        ],
      },
    ],
    items: [
      {
        sku,
        quantity,
        total,
        breakdowns: [
          {
            breakdownType: "ProductCharges",
            amount: principal,
            breakdowns: [{ breakdownType: "OurPricePrincipal", amount: principal }],
          },
          {
            breakdownType: "Tax",
            amount: tax,
            breakdowns: [{ breakdownType: "OurPriceTax", amount: tax }],
          },
          {
            breakdownType: "TaxCollectedAtSource",
            amount: tcs,
            breakdowns: [{ breakdownType: "TCS-IGST", amount: tcs }],
          },
          {
            breakdownType: "AmazonFees",
            amount: -56.64,
            breakdowns: [fee("FixedClosingFee", -48, -8.64)],
          },
        ],
      },
    ],
  });
}

function refundOrder(
  id: string,
  orderId: string,
  sku: string,
  quantity: number,
  principal: number,
  tax: number,
  tcs: number,
  unknown: number,
  total: number,
): Record<string, unknown> {
  const itemBreakdowns: FixtureBreakdown[] = [
    {
      breakdownType: "ProductCharges",
      amount: principal,
      breakdowns: [{ breakdownType: "OurPricePrincipal", amount: principal }],
    },
    {
      breakdownType: "Tax",
      amount: tax,
      breakdowns: [{ breakdownType: "OurPriceTax", amount: tax }],
    },
    {
      breakdownType: "TaxCollectedAtSource",
      amount: tcs,
      breakdowns: [{ breakdownType: "TCS-IGST", amount: tcs }],
    },
    ...(unknown !== 0 ? [{ breakdownType: "SyntheticUnknownCharge", amount: unknown }] : []),
  ];
  return fixtureTransaction({
    transactionId: id,
    orderId,
    transactionType: "Refund",
    description: "Refund Order",
    status: "DEFERRED",
    postedDate: "2026-11-26T07:00:00Z",
    total,
    summary: [{ breakdownType: "Refund", amount: total }],
    items: [{ sku, quantity, total, breakdowns: itemBreakdowns }],
  });
}

const MFN_POSTAGE = (id: string, orderId: string): Record<string, unknown> =>
  fixtureTransaction({
    transactionId: id,
    orderId,
    transactionType: "ServiceFee",
    description: "MfnPostageFee",
    status: "DEFERRED",
    postedDate: "2026-11-19T07:38:12Z",
    total: -88.5,
    summary: [
      {
        breakdownType: "Expenses",
        amount: -88.5,
        breakdowns: [{ breakdownType: "AmazonFees", amount: -88.5 }],
      },
    ],
    items: [
      {
        sku: "",
        quantity: 0,
        total: -88.5,
        breakdowns: [
          {
            breakdownType: "AmazonFees",
            amount: -88.5,
            breakdowns: [fee("MFNPostageFee", -75, -13.5)],
          },
        ],
      },
    ],
  });

/** Synthetic listTransactions results by order ID (see the comment above). */
export const FINANCE_TRANSACTION_FIXTURES: Readonly<
  Record<string, readonly Record<string, unknown>[]>
> = {
  // Not returned: sale 798.00, net 649.48.
  "408-1000010-1010101": [
    orderPayment(
      "TX-TEST-0010-SALE",
      "408-1000010-1010101",
      "STOLE-BG-OS",
      2,
      676.27,
      121.73,
      -3.38,
      737.98,
    ),
    MFN_POSTAGE("TX-TEST-0010-POST", "408-1000010-1010101"),
  ],
  // Partially returned (1 of 2): sale 1698.00, refund -850.40, net 783.76.
  "408-1000002-2222222": [
    orderPayment(
      "TX-TEST-0002-SALE",
      "408-1000002-2222222",
      "KURTI-RD-L",
      2,
      1438.98,
      259.02,
      -7.2,
      1634.16,
    ),
    refundOrder(
      "TX-TEST-0002-RFND",
      "408-1000002-2222222",
      "KURTI-RD-L",
      1,
      -719.49,
      -129.51,
      3.6,
      -5,
      -850.4,
    ),
  ],
  // Fully returned: sale 2499.00, refund -2488.41, net -56.64.
  "408-1000003-3333333": [
    orderPayment(
      "TX-TEST-0003-SALE",
      "408-1000003-3333333",
      "SAREE-SLK-MR",
      1,
      2117.8,
      381.2,
      -10.59,
      2431.77,
    ),
    refundOrder(
      "TX-TEST-0003-RFND",
      "408-1000003-3333333",
      "SAREE-SLK-MR",
      1,
      -2117.8,
      -381.2,
      10.59,
      0,
      -2488.41,
    ),
  ],
};

const summaryLine = (breakdownType: string, amount: number, children: unknown[] | null = null) => ({
  breakdownType,
  breakdownAmount: { currencyAmount: amount, currencyCode: "INR" },
  breakdowns: children,
});

/**
 * Synthetic listSummary payload for November 2026 in the live India shape (payload.summaries,
 * breakdownAmount, null leaf breakdowns). Every amount is invented; groups add up to their lines
 * and each net proceeds to its groups.
 */
export const FINANCE_SUMMARY_FIXTURE = {
  payload: {
    nextToken: null,
    summaries: [
      {
        partnerMetadata: {
          partnerId: "SYNTHETICPARTNER",
          accountType: "COD_FEES",
          marketplaceId: "A21TJRUUN4KGV",
        },
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        netProceeds: { currencyAmount: 850.25, currencyCode: "INR" },
        relatedIdentifiers: null,
        breakdowns: [
          summaryLine("EARNINGS", 1000.5, [
            summaryLine("SALES", 900),
            summaryLine("PRODUCT_TAX", 110.5),
            summaryLine("PROMOTIONAL_REBATES", -10),
          ]),
          summaryLine("AMAZON_SERVICE_CHARGES_AND_FEES", -150.25, [
            summaryLine("AMAZON_FEES", -150.25),
          ]),
        ],
      },
      {
        partnerMetadata: {
          partnerId: "SYNTHETICPARTNER",
          accountType: "ELECTRONIC_TRANSACTIONS",
          marketplaceId: "A21TJRUUN4KGV",
        },
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        netProceeds: { currencyAmount: 1500, currencyCode: "INR" },
        relatedIdentifiers: null,
        breakdowns: [
          summaryLine("EARNINGS", 2000, [summaryLine("SALES", 2000)]),
          summaryLine("AMAZON_SERVICE_CHARGES_AND_FEES", -500, [
            summaryLine("ADVERTISING", -120),
            summaryLine("AMAZON_FEES", -380),
          ]),
        ],
      },
    ],
  },
} as const;

const subBalance = (balanceType: string, amount: number, children: unknown[] | null = null) => ({
  amount: { currencyCode: "INR", currencyAmount: amount },
  balances: children,
  balanceType,
});

const accountBalances = (
  accountType: string,
  [total, available, reserved, deferred, reserve]: readonly number[],
) => ({
  amount: { currencyCode: "INR", currencyAmount: total },
  asOfDate: null,
  balances: [
    subBalance("AVAILABLE", available ?? 0),
    subBalance("RESERVED", reserved ?? 0, [
      subBalance("DEFERRED", deferred ?? 0),
      subBalance("ACCOUNT_LEVEL_RESERVE", reserve ?? 0),
    ]),
  ],
  balanceType: "TOTAL",
  lastUpdatedTime: "2026-12-01T09:30:00.000+05:30",
  partnerMetadata: {
    partnerId: "SYNTHETICPARTNER",
    accountType,
    marketplaceId: "A21TJRUUN4KGV",
  },
});

/**
 * Synthetic listBalances response in the live India shape (1 Dec 2026): one TOTAL per account type
 * with AVAILABLE and RESERVED under it and DEFERRED and ACCOUNT_LEVEL_RESERVE under RESERVED; only
 * the TOTAL carries partnerMetadata, asOfDate and lastUpdatedTime. Every amount is invented and adds
 * up the way the live data does. The top-level wrapper is the documented one (unverified live).
 */
export const FINANCE_BALANCES_FIXTURE = {
  nextToken: null,
  balances: [
    accountBalances("COD_FEES", [300, 250, 50, 50, 0]),
    accountBalances("ELECTRONIC_TRANSACTIONS", [1250.75, 1000.5, 250.25, 200.25, 50]),
  ],
} as const;
