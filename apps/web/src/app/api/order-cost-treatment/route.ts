import {
  OrderNotFoundError,
  setOrderCostTreatment,
  setOrderItemCostTreatment,
} from "@amazonxbaj/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/server/db";
import { parseJsonBody } from "@/server/json-body";
import { rejectUnsafeJsonWrite } from "@/server/json-write-guard";
import { requireApiSession, resolveApiSellerAccount } from "@/server/session";

const MAX_ID_LENGTH = 64;
const MAX_RETURNED_QUANTITY = 100000;

const bodySchema = z
  .object({
    amazonOrderId: z.string().trim().min(1).max(MAX_ID_LENGTH, "Invalid amazonOrderId"),
    treatment: z.enum(["recovered", "lost"]).nullable(),
    amazonOrderItemId: z
      .string()
      .trim()
      .min(1, "Invalid amazonOrderItemId")
      .max(MAX_ID_LENGTH, "Invalid amazonOrderItemId")
      .nullish(),
    returnedQuantity: z
      .number("returnedQuantity must be a whole number, zero or more")
      .int("returnedQuantity must be a whole number, zero or more")
      .min(0, "returnedQuantity must be a whole number, zero or more")
      .max(MAX_RETURNED_QUANTITY, "returnedQuantity is too large")
      .nullish(),
    // Validated against the session by resolveApiSellerAccount.
    sellerAccountId: z.unknown().optional(),
  })
  .refine((body) => body.returnedQuantity == null || body.amazonOrderItemId != null, {
    message: "returnedQuantity needs amazonOrderItemId",
  });

/**
 * Saves the seller's recovered/lost mark for a returned order's COGS and packing: for one order
 * item when `amazonOrderItemId` is given (with an optional `returnedQuantity`), else for the
 * whole order.
 */
export async function POST(request: Request) {
  const rejected = rejectUnsafeJsonWrite(request);
  if (rejected) return rejected;

  const session = await requireApiSession();
  if (!session) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const parsed = await parseJsonBody(request, bodySchema);
  if (!parsed.ok) return parsed.response;
  const { amazonOrderId, treatment, amazonOrderItemId, returnedQuantity, sellerAccountId } =
    parsed.data;

  const db = getDb();
  try {
    const account = await resolveApiSellerAccount(db, session, sellerAccountId);
    if (!account.ok) {
      return NextResponse.json({ error: account.error }, { status: account.status });
    }
    if (amazonOrderItemId == null) {
      await setOrderCostTreatment(db, account.sellerAccountId, amazonOrderId, treatment);
    } else {
      await setOrderItemCostTreatment(
        db,
        account.sellerAccountId,
        amazonOrderId,
        amazonOrderItemId,
        treatment,
        returnedQuantity ?? null,
      );
    }
    return NextResponse.json({ ok: true, treatment });
  } catch (error: unknown) {
    const notFound = error instanceof OrderNotFoundError;
    return NextResponse.json(
      { error: notFound ? "Order not found" : "Could not save the returned-cost mark" },
      { status: notFound ? 404 : 500 },
    );
  }
}
