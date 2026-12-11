'use client';

import Link from 'next/link';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Banknote, Lock, Mail, MessageSquare, Pencil } from 'lucide-react';
import { CustomerOwnerBadge } from '@/components/dashboard/customers/CustomerOwnerControls';
import type { CustomerProfileData } from '@/hooks/useCustomerDetail';

export function CustomerDetailHeader({
  customer,
  totalBalanceOwed,
  isLockedOtherOwner,
  onEdit,
  onReassigned,
  onRefundCredit,
}: {
  customer: CustomerProfileData;
  totalBalanceOwed: number;
  isLockedOtherOwner: boolean;
  onEdit: () => void;
  onReassigned: () => void;
  onRefundCredit?: () => void;
}) {
  return (
    <>
      <Card>
        <CardHeader className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
          <Avatar className="h-16 w-16">
            <AvatarFallback className="text-2xl">
              {(customer.fullName?.[0] || 'U').toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div className="flex-1">
            <CardTitle className="text-3xl font-headline">
              {customer.fullName || 'Unnamed Customer'}
            </CardTitle>
            <div className="mt-2">
              <CustomerOwnerBadge
                customerId={customer.id}
                customerName={customer.fullName}
                assignedAgentId={customer.assignedAgentId}
                assignedAgentName={customer.assignedAgentName}
                assignedSource={customer.assignedSource}
                onReassigned={onReassigned}
              />
            </div>
            <div className="flex flex-col gap-1 mt-2 mb-4 text-sm text-muted-foreground">
              {customer.email && (
                <div className="flex items-center gap-2">
                  <span>✉️</span> {customer.email}
                </div>
              )}
              {customer.mobileNumber && (
                <div className="flex items-center gap-2">
                  <span>📱</span> {customer.mobileNumber}
                </div>
              )}

              {customer.region || customer.province ? (
                <div className="flex items-start gap-2">
                  <span>📍</span>
                  <div>
                    <div>
                      {customer.streetAddress && `${customer.streetAddress}, `}
                      {customer.barangay}
                    </div>
                    <div>
                      {customer.city}, {customer.province}
                    </div>
                    <div className="text-xs opacity-75">
                      {customer.region} {customer.postalCode}
                    </div>
                  </div>
                </div>
              ) : customer.addressLine ? (
                <div className="flex items-center gap-2">
                  <span>📍</span> {customer.addressLine}
                </div>
              ) : null}

              {customer.facebookProfileLink && (
                <div className="flex items-center gap-2">
                  <svg
                    className="w-4 h-4 text-[#1877F2]"
                    aria-hidden="true"
                    xmlns="http://www.w3.org/2000/svg"
                    fill="currentColor"
                    viewBox="0 0 8 19"
                  >
                    <path
                      fillRule="evenodd"
                      d="M6.135 3H8V0H6.135a4.147 4.147 0 0 0-4.142 4.142V6H0v3h2v9.938h3V9h2.021l.592-3H5V3.591A.6.6 0 0 1 5.592 3h.543Z"
                      clipRule="evenodd"
                    />
                  </svg>
                  <a
                    href={customer.facebookProfileLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-600 hover:underline"
                  >
                    Facebook Profile
                  </a>
                </div>
              )}
            </div>
            <CardDescription className="text-base mt-2">
              Total Outstanding Balance:{' '}
              <span className="font-bold text-destructive">
                ₱{Number(totalBalanceOwed || 0).toFixed(2)}
              </span>
            </CardDescription>
            {customer.storeCredit && Number(customer.storeCredit) > 0 ? (
              <CardDescription className="text-base mt-1 text-green-600 font-semibold">
                Store credit: ₱{Number(customer.storeCredit || 0).toFixed(2)}
              </CardDescription>
            ) : null}
          </div>
          <div className="self-start flex flex-wrap items-center gap-2">
            {customer.psid && (
              <Button size="sm" asChild className="bg-blue-600 hover:bg-blue-700 text-white">
                <Link href={`/dashboard/chat?psid=${encodeURIComponent(customer.psid)}`}>
                  <MessageSquare className="h-4 w-4 mr-2" /> Message on Live Chat
                </Link>
              </Button>
            )}
            <Button variant="outline" size="sm" asChild>
              <Link
                href={`/dashboard/customers/email?customerId=${customer.id}&email=${encodeURIComponent(
                  customer.email || ''
                )}&name=${encodeURIComponent(customer.fullName || '')}`}
              >
                <Mail className="h-4 w-4 mr-2 text-primary" /> Email Suki
              </Link>
            </Button>
            {!isLockedOtherOwner && (
              <Button variant="outline" size="sm" onClick={onEdit}>
                <Pencil className="h-4 w-4 mr-2" /> Edit
              </Button>
            )}
            {onRefundCredit && Number(customer.storeCredit || 0) > 0.009 && (
              <Button variant="outline" size="sm" onClick={onRefundCredit}>
                <Banknote className="h-4 w-4 mr-2" /> Refund Store Credit
              </Button>
            )}
          </div>
        </CardHeader>
      </Card>

      {isLockedOtherOwner && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
          <Lock className="h-4 w-4 shrink-0" />
          <span>
            This customer is assigned to <strong>{customer.assignedAgentName || 'another sales agent'}</strong>. Sales staff cannot edit or process orders for another agent&apos;s customer.
          </span>
        </div>
      )}
    </>
  );
}
