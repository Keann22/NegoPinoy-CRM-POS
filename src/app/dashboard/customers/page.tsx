'use client';

import Link from 'next/link';
import { MoreHorizontal, Star, Search, Mail, Sparkles, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { AddCustomerDialog } from '@/components/dashboard/add-customer-dialog';
import { useRouter } from 'next/navigation';
import { useState, useEffect } from 'react';
import { useCustomerProfileIndex } from '@/hooks/useCustomerPersona';
import { useCustomersList } from '@/hooks/useCustomersList';
import { useRoleCheck } from '@/hooks/useRoleCheck';
import { useToast } from '@/hooks/use-toast';
import {
  CustomerPersonaCell,
  CustomerPersonaFilterBar,
  type PersonaFilterKey,
} from '@/components/dashboard/customers/CustomerPersonaListParts';
import {
  CustomerAgentFilterBar,
  CustomerOwnerBadge,
  ReassignCustomerDialog,
} from '@/components/dashboard/customers/CustomerOwnerControls';

export default function CustomersPage() {
  const router = useRouter();
  const { toast } = useToast();
  const { isManagement } = useRoleCheck();
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [editingCustomer, setEditingCustomer] = useState<any | null>(null);
  const [reassignTarget, setReassignTarget] = useState<any | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [personaFilter, setPersonaFilter] = useState<PersonaFilterKey>('all');
  const [agentFilter, setAgentFilter] = useState<string>('all');
  const itemsPerPage = 10;

  const {
    profiles,
    byCustomerId,
    totalProfiled,
    worthMessagingCount,
    batchRunning,
    runBatch,
  } = useCustomerProfileIndex();

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedQuery(searchQuery);
      setCurrentPage(1);
    }, 500);
    return () => clearTimeout(handler);
  }, [searchQuery]);

  const { filteredCustomers, listLoading, agents, isSalesOnly, reload } = useCustomersList(
    debouncedQuery,
    personaFilter,
    agentFilter,
    profiles
  );

  const handleBatchBuild = async () => {
    try {
      const res = await runBatch(5);
      toast({
        title: 'Customer personas updated',
        description: `Built ${res.generated} of ${res.totalAttempted} customer persona(s).`,
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Could not build personas',
        description: err instanceof Error ? err.message : 'Batch error',
      });
    }
  };

  const paginatedData = filteredCustomers
    ? filteredCustomers.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage)
    : [];
  const totalPages = filteredCustomers ? Math.ceil(filteredCustomers.length / itemsPerPage) : 0;

  return (
    <Card>
      <CardHeader className="flex flex-col space-y-4 md:flex-row md:items-center md:justify-between md:space-y-0">
        <div>
          <CardTitle className="font-headline">Customer CRM</CardTitle>
          <CardDescription>
            {isSalesOnly
              ? 'Your assigned suki accounts & AI personas.'
              : `Search and manage customer profiles & AI personas (${totalProfiled} profiled).`}
          </CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              type="search"
              placeholder="Search by name..."
              className="pl-8 w-[220px]"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <Button variant="secondary" onClick={handleBatchBuild} disabled={batchRunning}>
            <Sparkles className={`w-4 h-4 mr-1.5 text-amber-500 ${batchRunning ? 'animate-spin' : ''}`} />
            {batchRunning ? 'Building...' : 'Build AI Personas (+5)'}
          </Button>
          <Button variant="outline" asChild>
            <Link href="/dashboard/customers/email">
              <Mail className="w-4 h-4 mr-1.5 text-primary" />
              Email Sender
            </Link>
          </Button>
          <AddCustomerDialog onSuccess={() => reload()} />
        </div>
      </CardHeader>

      {editingCustomer && (
        <AddCustomerDialog
          open={!!editingCustomer}
          onOpenChange={(open) => !open && setEditingCustomer(null)}
          customerToEdit={editingCustomer}
          onSuccess={() => {
            setEditingCustomer(null);
            reload();
          }}
        />
      )}

      {reassignTarget && (
        <ReassignCustomerDialog
          open={!!reassignTarget}
          onOpenChange={(open) => !open && setReassignTarget(null)}
          customerId={reassignTarget.id}
          customerName={reassignTarget.full_name || 'Customer'}
          currentAgentId={reassignTarget.assigned_agent_id || null}
          currentAgentName={reassignTarget.assigned_agent_name || null}
          onReassigned={() => reload()}
        />
      )}

      <CardContent>
        {!isSalesOnly && (
          <CustomerAgentFilterBar
            agents={agents}
            selectedAgent={agentFilter}
            onChange={(id) => {
              setAgentFilter(id);
              setCurrentPage(1);
            }}
          />
        )}
        <CustomerPersonaFilterBar
          personaFilter={personaFilter}
          totalProfiled={totalProfiled}
          worthMessagingCount={worthMessagingCount}
          onChange={(key) => {
            setPersonaFilter(key);
            setCurrentPage(1);
          }}
        />
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Customer</TableHead>
              <TableHead>Assigned To</TableHead>
              <TableHead>Tier</TableHead>
              <TableHead>Customer Persona &amp; Profile</TableHead>
              <TableHead>Spend &amp; Engagement</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {listLoading &&
              Array.from({ length: 3 }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell><Skeleton className="h-4 w-32" /></TableCell>
                  <TableCell><Skeleton className="h-5 w-24" /></TableCell>
                  <TableCell><Skeleton className="h-6 w-24 rounded-full" /></TableCell>
                  <TableCell><Skeleton className="h-10 w-32" /></TableCell>
                  <TableCell><Skeleton className="h-4 w-16" /></TableCell>
                  <TableCell><Skeleton className="h-8 w-8 ml-auto" /></TableCell>
                </TableRow>
              ))}
            {!listLoading &&
              paginatedData &&
              paginatedData.map((cust) => (
                <TableRow key={cust.id}>
                  <TableCell>
                    <Link href={`/dashboard/customers/${cust.id}`} className="font-medium text-primary hover:underline">
                      {cust.full_name || 'Unknown'}
                    </Link>
                    <div className="text-xs text-muted-foreground font-mono mt-1">{cust.psid}</div>
                  </TableCell>
                  <TableCell>
                    <CustomerOwnerBadge
                      customerId={cust.id}
                      customerName={cust.full_name}
                      assignedAgentId={cust.assigned_agent_id}
                      assignedAgentName={cust.assigned_agent_name}
                      assignedSource={cust.assigned_source}
                      compact
                      onReassigned={reload}
                    />
                  </TableCell>
                  <TableCell>
                    <span
                      className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold ${
                        cust.suki_tier?.toLowerCase() === 'vip'
                          ? 'bg-amber-500/10 text-amber-500 border border-amber-500/20'
                          : cust.suki_tier?.toLowerCase() === 'regular'
                          ? 'bg-blue-500/10 text-blue-500 border border-blue-500/20'
                          : 'bg-slate-100 text-slate-500 border border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                      }`}
                    >
                      {cust.suki_tier?.toLowerCase() === 'vip' && <Star className="w-3 h-3 mr-1" />}
                      {cust.suki_tier?.toUpperCase() || 'NEWBIE'}
                    </span>
                  </TableCell>
                  <TableCell>
                    <CustomerPersonaCell
                      profile={byCustomerId.get(cust.id)}
                      stoveType={cust.stove_type}
                      familySize={cust.family_size}
                    />
                  </TableCell>
                  <TableCell className="font-medium">
                    <div className="text-emerald-500 font-medium mb-1">
                      ₱{Number(cust.total_lifetime_spend || 0).toLocaleString()}
                    </div>
                    {cust.pain_points && Object.keys(cust.pain_points).length > 0 && (
                      <div className="text-xs text-muted-foreground flex items-center">
                        <span className="w-1.5 h-1.5 bg-rose-500 rounded-full mr-1.5"></span>
                        {Object.keys(cust.pain_points).length} Pain point(s) recorded
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button aria-haspopup="true" size="icon" variant="ghost">
                          <MoreHorizontal className="h-4 w-4" />
                          <span className="sr-only">Toggle menu</span>
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuLabel>Actions</DropdownMenuLabel>
                        <DropdownMenuItem onClick={() => router.push(`/dashboard/customers/${cust.id}`)}>
                          View Account
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setEditingCustomer(cust)}>Edit</DropdownMenuItem>
                        {isManagement && (
                          <DropdownMenuItem onClick={() => setReassignTarget(cust)}>
                            Reassign Owner
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem className="text-destructive focus:text-destructive focus:bg-destructive/10">
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
          </TableBody>
        </Table>
        {!listLoading && (!filteredCustomers || filteredCustomers.length === 0) && (
          <div className="flex flex-col items-center justify-center text-center border-2 border-dashed rounded-lg p-12 mt-4">
            {debouncedQuery.trim() ? (
              <>
                <p className="text-lg font-semibold">No customers found</p>
                <p className="text-muted-foreground mt-2">Try adjusting your search criteria.</p>
              </>
            ) : personaFilter !== 'all' ? (
              <>
                <Users className="h-10 w-10 text-muted-foreground mb-4 opacity-50" />
                <p className="text-lg font-semibold">No customers in this group yet</p>
                <p className="text-muted-foreground mt-2">
                  Only customers with a persona are listed here. Use &quot;Build AI Personas&quot; to add more.
                </p>
              </>
            ) : (
              <>
                <Users className="h-10 w-10 text-muted-foreground mb-4 opacity-50" />
                <p className="text-lg font-semibold">No customers yet</p>
                <p className="text-muted-foreground mt-2">
                  You haven&apos;t added any customers. Click &quot;Add Customer&quot; to get started.
                </p>
              </>
            )}
          </div>
        )}
      </CardContent>
      {filteredCustomers && filteredCustomers.length > 0 && (
        <CardFooter className="flex flex-col sm:flex-row justify-between items-center py-4 gap-4 border-t">
          <div className="text-xs text-muted-foreground text-center sm:text-left">
            Showing <strong>{(currentPage - 1) * itemsPerPage + 1}</strong>-
            <strong>{Math.min(currentPage * itemsPerPage, filteredCustomers.length)}</strong> of{' '}
            <strong>{filteredCustomers.length}</strong> results
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
              disabled={currentPage === 1}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
              disabled={currentPage === totalPages}
            >
              Next
            </Button>
          </div>
        </CardFooter>
      )}
    </Card>
  );
}
