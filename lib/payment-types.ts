export type PaymentMethod = 'cash' | 'yape' | 'transfer' | 'card'
export type PaymentStatus = 'paid' | 'pending' | 'overdue' | 'voided' | 'refunded'

export type PaymentRecord = {
  id: string
  memberName: string
  description: string
  amount: number
  amountPaid: number
  balance: number
  currency: string
  method: PaymentMethod
  status: PaymentStatus
  dueDate: string | null
  paidAt: string | null
  reference: string | null
  memberId: string | null
  planId: string | null
  startsOn: string | null
  membershipId: string | null
  voidedAt: string | null
  voidReason: string | null
  createdAt: string
}
