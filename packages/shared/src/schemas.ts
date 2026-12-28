import { z } from "zod";

export const OutcomeSchema = z.enum(["up", "down"]);
export const OrderActionSchema = z.enum(["buy", "sell"]);
export const TimeInForceSchema = z.enum(["good_till_canceled", "immediate_or_cancel"]);

export const PriceStringSchema = z
  .string()
  .regex(/^0\.(0[1-9]|[1-9][0-9])$/, "Price must be between 0.01 and 0.99");

export const CountStringSchema = z
  .string()
  .regex(/^\d+(\.\d{1,2})?$/, "Count must have at most 2 decimal places")
  .refine((v) => {
    const n = Number(v);
    return n >= 0.01 && n <= 10_000;
  }, "Count must be between 0.01 and 10000");

export const ClientOrderIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9._:-]+$/, "Invalid client_order_id characters");

export const CreateOrderSchema = z.object({
  market_ticker: z.string().min(3).max(64),
  outcome: OutcomeSchema,
  action: OrderActionSchema,
  price: PriceStringSchema,
  count: CountStringSchema,
  time_in_force: TimeInForceSchema.default("good_till_canceled"),
  post_only: z.boolean().default(false),
  client_order_id: ClientOrderIdSchema,
});

export const BatchCreateOrdersSchema = z.object({
  orders: z.array(CreateOrderSchema).min(1).max(20),
});

export const BatchCancelOrdersSchema = z.object({
  order_ids: z.array(z.string().min(1)).min(1).max(100),
});

export const MarketQuickBuySchema = z.object({
  market_ticker: z.string().min(3).max(64),
  outcome: OutcomeSchema,
  amount_dollars: z.number().positive().max(10_000),
  max_price: PriceStringSchema.optional(),
  client_order_id: ClientOrderIdSchema.optional(),
});

export const CreateBoostSchema = z.object({
  market_ticker: z.string().min(3).max(64),
  outcome: OutcomeSchema,
  stake: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/)
    .refine((v) => {
      const n = Number(v);
      return n >= 1 && n <= 100;
    }, "Stake must be between 1 and 100"),
  expected_price: PriceStringSchema.optional(),
  expected_max_payout: z.string().optional(),
  client_order_id: ClientOrderIdSchema,
});

export const CopyTakeSchema = z.object({
  amount_dollars: z.number().positive().max(100).default(5),
});

export const CreateTakeSchema = z.object({
  market_ticker: z.string().min(3).max(64),
  outcome: OutcomeSchema,
  amount: z.string(),
  entry_price: PriceStringSchema,
  body: z.string().max(280).default(""),
  gif_url: z.string().url().nullable().optional(),
});

export const BundleOrderSchema = z.object({
  picks: z
    .array(
      z.object({
        market_ticker: z.string().min(3).max(64),
        outcome: OutcomeSchema,
        amount_dollars: z.number().positive().max(10_000),
        max_price: PriceStringSchema.optional(),
      }),
    )
    .min(1)
    .max(20),
  take_body: z.string().max(280).optional(),
});

export const PasskeyUsernameSchema = z
  .string()
  .min(3)
  .max(32)
  .regex(/^[a-zA-Z0-9_-]+$/);

export const PasskeyRegisterOptionsSchema = z.object({
  username: PasskeyUsernameSchema.optional(),
});

export const PasskeyLoginOptionsSchema = z.object({
  credential_id: z.string().min(8).max(512).optional(),
});

export const PasskeyRegisterVerifySchema = z.object({
  challenge_id: z.string().min(8).max(128),
  username: PasskeyUsernameSchema.optional(),
  credential: z.record(z.string(), z.unknown()),
  smart_account_contract_id: z
    .string()
    .regex(/^C[A-Z0-9]{55}$/, "smart_account_contract_id must be a Stellar contract address")
    .optional(),
});

export const PasskeyLoginVerifySchema = z.object({
  challenge_id: z.string().min(8).max(128),
  credential: z.record(z.string(), z.unknown()),
});

export const PasskeyRecoveryOptionsSchema = z.object({
  contract_id: z
    .string()
    .regex(/^C[A-Z0-9]{55}$/, "contract_id must be a Stellar contract address"),
  credential_id: z.string().min(8).max(512).optional(),
});

export const PasskeyRecoveryVerifySchema = z.object({
  challenge_id: z.string().min(8).max(128),
  contract_id: z
    .string()
    .regex(/^C[A-Z0-9]{55}$/, "contract_id must be a Stellar contract address"),
  credential: z.record(z.string(), z.unknown()),
});

export const BotAuthSchema = z.object({
  username: PasskeyUsernameSchema.optional(),
});

export const FaucetRequestSchema = z.object({
  amount_dollars: z.number().positive().max(1_000).default(100),
});

export const WalletBirthProvenanceSchema = z.object({
  birth_wasm_hash: z.string().regex(/^[a-fA-F0-9]{64}$/),
  creation_transaction_hash: z.string().regex(/^[a-fA-F0-9]{64}$/),
  creation_ledger: z.number().int().positive(),
  birth_constructor_args_hash: z.string().regex(/^[a-fA-F0-9]{64}$/),
});

export type WalletBirthProvenance = z.infer<typeof WalletBirthProvenanceSchema>;

export const BindSmartAccountSchema = z.object({
  contract_id: z
    .string()
    .regex(/^C[A-Z0-9]{55}$/, "contract_id must be a Stellar contract address"),
  credential_id: z.string().min(8).max(512).optional(),
  wallet_provenance: WalletBirthProvenanceSchema.optional(),
});

export const ConfirmVaultDepositSchema = z.object({
  tx_hash: z.string().regex(/^[a-fA-F0-9]{64}$/, "tx_hash must be a 64-character hex hash"),
  amount_dollars: z.number().positive().max(10_000).optional(),
});

export const ConfirmVaultWithdrawalSchema = z.object({
  tx_hash: z.string().regex(/^[a-fA-F0-9]{64}$/, "tx_hash must be a 64-character hex hash"),
});

export const ConfirmSessionKeySchema = z.object({
  public_key: z.string().regex(/^[a-fA-F0-9]{64}$/, "public_key must be 32-byte hex"),
});

export const CurveQuoteRequestSchema = z.object({
  mean: z.number().positive(),
  sigma: z.number().positive(),
  stake: z.union([z.string(), z.number()]),
});

export const CurveTradeRequestSchema = CurveQuoteRequestSchema.extend({
  client_order_id: ClientOrderIdSchema,
});
