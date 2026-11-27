import type { Order, ProceedsBreakdown } from "@amazonxbaj/shared";

const IN_SALES_CHANNEL = {
  channelName: "Amazon.in",
  marketplaceId: "A21TJRUUN4KGV",
  marketplaceName: "Amazon.in",
} as const;

interface MockBreakdownAmounts {
  item: string;
  shipping: string;
  tax: string;
  discount: string;
  codFee: string;
}

// Mock-only proceeds breakdowns. Amounts and the negative DISCOUNT sign are illustrative, not verified Amazon behaviour.
function mockBreakdowns(amounts: MockBreakdownAmounts): ProceedsBreakdown[] {
  return [
    { type: "ITEM", monetaryAmount: { amount: amounts.item, currencyCode: "INR" } },
    { type: "SHIPPING", monetaryAmount: { amount: amounts.shipping, currencyCode: "INR" } },
    { type: "TAX", monetaryAmount: { amount: amounts.tax, currencyCode: "INR" } },
    { type: "DISCOUNT", monetaryAmount: { amount: amounts.discount, currencyCode: "INR" } },
    { type: "COD_FEE", monetaryAmount: { amount: amounts.codFee, currencyCode: "INR" } },
  ];
}

const BREAKDOWNS_1000001 = mockBreakdowns({
  item: "799.00",
  shipping: "40.00",
  tax: "96.00",
  discount: "-50.00",
  codFee: "20.00",
});
const BREAKDOWNS_1000002 = mockBreakdowns({
  item: "1698.00",
  shipping: "60.00",
  tax: "204.00",
  discount: "-100.00",
  codFee: "25.00",
});
const BREAKDOWNS_1000003 = mockBreakdowns({
  item: "2499.00",
  shipping: "50.00",
  tax: "300.00",
  discount: "-250.00",
  codFee: "30.00",
});
const BREAKDOWNS_1000006 = mockBreakdowns({
  item: "599.00",
  shipping: "40.00",
  tax: "72.00",
  discount: "-30.00",
  codFee: "20.00",
});
const BREAKDOWNS_1000008 = mockBreakdowns({
  item: "3499.00",
  shipping: "80.00",
  tax: "420.00",
  discount: "-350.00",
  codFee: "35.00",
});
const BREAKDOWNS_1000010 = mockBreakdowns({
  item: "798.00",
  shipping: "40.00",
  tax: "96.00",
  discount: "-40.00",
  codFee: "20.00",
});

export const MOCK_ORDERS: readonly Order[] = [
  {
    orderId: "408-1000001-1111111",
    createdTime: "2026-11-20T08:15:00.000Z",
    lastUpdatedTime: "2026-11-20T09:00:00.000Z",
    salesChannel: IN_SALES_CHANNEL,
    fulfillment: {
      fulfillmentStatus: "UNSHIPPED",
      fulfilledBy: "MFN",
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
          asin: "B0MOCKKURT01",
          title: "Women's Cotton Straight Kurti - Blue (M)",
          sellerSku: "KURTI-BL-M",
          price: { unitPrice: { amount: "799.00", currencyCode: "INR" } },
        },
        proceeds: {
          proceedsTotal: { amount: "799.00", currencyCode: "INR" },
          breakdowns: BREAKDOWNS_1000001,
        },
        programs: ["EASY_SHIP"],
      },
    ],
  },
  {
    orderId: "408-1000002-2222222",
    createdTime: "2026-11-20T10:30:00.000Z",
    lastUpdatedTime: "2026-11-21T14:20:00.000Z",
    salesChannel: IN_SALES_CHANNEL,
    fulfillment: {
      fulfillmentStatus: "SHIPPED",
      fulfilledBy: "MFN",
      shipByWindow: { latestDateTime: "2026-11-22T18:29:59.000Z" },
    },
    proceeds: { breakdowns: BREAKDOWNS_1000002 },
    orderItems: [
      {
        orderItemId: "item-1000002-1",
        quantityOrdered: 2,
        product: {
          asin: "B0MOCKKURT02",
          title: "Women's Cotton Straight Kurti - Red (L)",
          sellerSku: "KURTI-RD-L",
          price: { unitPrice: { amount: "849.00", currencyCode: "INR" } },
        },
        proceeds: {
          proceedsTotal: { amount: "1698.00", currencyCode: "INR" },
          breakdowns: BREAKDOWNS_1000002,
        },
        programs: ["EASY_SHIP"],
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
    fulfillment: {
      fulfillmentStatus: "SHIPPED",
      fulfilledBy: "AFN",
      shipByWindow: { latestDateTime: "2026-11-22T18:29:59.000Z" },
    },
    proceeds: { breakdowns: BREAKDOWNS_1000003 },
    orderItems: [
      {
        orderItemId: "item-1000003-1",
        quantityOrdered: 1,
        product: {
          asin: "B0MOCKSARE01",
          title: "Banarasi Silk Saree - Maroon",
          sellerSku: "SAREE-SLK-MR",
          price: { unitPrice: { amount: "2499.00", currencyCode: "INR" } },
        },
        proceeds: {
          proceedsTotal: { amount: "2499.00", currencyCode: "INR" },
          breakdowns: BREAKDOWNS_1000003,
        },
        programs: ["FBA", "PRIME"],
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
      fulfilledBy: "MFN",
    },
    orderItems: [
      {
        orderItemId: "item-1000004-1",
        quantityOrdered: 1,
        product: {
          asin: "B0MOCKDUPA01",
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
      fulfilledBy: "MFN",
      shipByWindow: { latestDateTime: "2026-11-24T18:29:59.000Z" },
    },
    orderItems: [
      {
        orderItemId: "item-1000005-1",
        quantityOrdered: 1,
        product: {
          asin: "B0MOCKKURT03",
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
      fulfilledBy: "MFN",
      shipByWindow: { latestDateTime: "2026-11-24T18:29:59.000Z" },
    },
    proceeds: { breakdowns: BREAKDOWNS_1000006 },
    orderItems: [
      {
        orderItemId: "item-1000006-1",
        quantityOrdered: 1,
        product: {
          asin: "B0MOCKPALA01",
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
      fulfilledBy: "MFN",
      shipByWindow: { latestDateTime: "2026-11-25T18:29:59.000Z" },
    },
    orderItems: [
      {
        orderItemId: "item-1000007-1",
        quantityOrdered: 3,
        product: {
          asin: "B0MOCKKURT01",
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
      fulfilledBy: "AFN",
      shipByWindow: { latestDateTime: "2026-11-25T18:29:59.000Z" },
    },
    proceeds: { breakdowns: BREAKDOWNS_1000008 },
    orderItems: [
      {
        orderItemId: "item-1000008-1",
        quantityOrdered: 1,
        product: {
          asin: "B0MOCKLEHG01",
          title: "Festive Embroidered Lehenga Set - Pink (M)",
          sellerSku: "LEHENGA-PK-M",
          price: { unitPrice: { amount: "3499.00", currencyCode: "INR" } },
        },
        proceeds: {
          proceedsTotal: { amount: "3499.00", currencyCode: "INR" },
          breakdowns: BREAKDOWNS_1000008,
        },
        programs: ["FBA"],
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
      fulfilledBy: "MFN",
    },
    orderItems: [
      {
        orderItemId: "item-1000009-1",
        quantityOrdered: 1,
        product: {
          asin: "B0MOCKKURT04",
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
    fulfillment: {
      fulfillmentStatus: "SHIPPED",
      fulfilledBy: "MFN",
      shipByWindow: { latestDateTime: "2026-11-26T18:29:59.000Z" },
    },
    proceeds: { breakdowns: BREAKDOWNS_1000010 },
    orderItems: [
      {
        orderItemId: "item-1000010-1",
        quantityOrdered: 2,
        product: {
          asin: "B0MOCKSTOL01",
          title: "Linen Printed Stole - Beige",
          sellerSku: "STOLE-BG-OS",
          price: { unitPrice: { amount: "399.00", currencyCode: "INR" } },
        },
        proceeds: {
          proceedsTotal: { amount: "798.00", currencyCode: "INR" },
          breakdowns: BREAKDOWNS_1000010,
        },
        programs: ["EASY_SHIP"],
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
      fulfilledBy: "MFN",
      shipByWindow: { latestDateTime: "2026-11-27T18:29:59.000Z" },
    },
    orderItems: [
      {
        orderItemId: "item-1000011-1",
        quantityOrdered: 1,
        product: {
          asin: "B0MOCKKURT05",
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
      fulfilledBy: "AFN",
      shipByWindow: { latestDateTime: "2026-11-28T18:29:59.000Z" },
    },
    orderItems: [
      {
        orderItemId: "item-1000012-1",
        quantityOrdered: 1,
        product: {
          asin: "B0MOCKKURT06",
          title: "Rayon A-Line Kurti - Mustard (L)",
          sellerSku: "KURTI-MS-L",
          price: { unitPrice: { amount: "949.00", currencyCode: "INR" } },
        },
        proceeds: { proceedsTotal: { amount: "949.00", currencyCode: "INR" } },
        programs: ["FBA"],
      },
    ],
  },
];
