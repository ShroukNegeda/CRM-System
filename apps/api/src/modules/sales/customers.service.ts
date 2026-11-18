import { prisma, type Tx } from '../../common/prisma.js';

/** Find or create the Customer for a conversation (dedupe by team + phone hash) and link it. */
export async function ensureCustomer(tx: Tx, conv: { id: string; teamId: string; customerId: string | null; contactName: string | null; contactPhoneEnc: string | null; contactPhoneHash: string | null; assigneeId: string | null }, ownerId: string | null, data: { fullName?: string; email?: string; nationality?: string } = {}) {
  if (conv.customerId) return tx.customer.findUniqueOrThrow({ where: { id: conv.customerId } });
  let customer = conv.contactPhoneHash ? await tx.customer.findFirst({ where: { teamId: conv.teamId, phoneHash: conv.contactPhoneHash } }) : null;
  if (!customer) {
    customer = await tx.customer.create({
      data: { fullName: data.fullName ?? conv.contactName ?? 'Unknown', email: data.email, nationality: data.nationality, phoneEnc: conv.contactPhoneEnc, phoneHash: conv.contactPhoneHash, teamId: conv.teamId, ownerId: ownerId ?? conv.assigneeId },
    });
  }
  await tx.conversation.update({ where: { id: conv.id }, data: { customerId: customer.id } });
  return customer;
}
export { prisma };
