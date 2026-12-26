"use client";

import { useState } from "react";
import { format } from "date-fns";
import { Building2, KeyRound, Loader2, Plus, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type AdminUser = {
  id: string;
  name: string | null;
  email?: string | null;
  phone: string | null;
  role: string;
  orgId: string | null;
  organization: string;
  createdAt: string;
  status: string;
  hasPassword?: boolean;
  disabledAt?: string | null;
};

const statusLabels: Record<string, { label: string; className: string }> = {
  active: { label: "Active", className: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  password_needed: { label: "Password needed", className: "border-amber-200 bg-amber-50 text-amber-800" },
  disabled: { label: "Disabled", className: "border-slate-200 bg-slate-100 text-slate-600" },
};

export function AdminAccounts({
  role,
  initialUsers,
  organizations = [],
}: {
  role: string;
  initialUsers: AdminUser[];
  organizations?: { id: string; name: string }[];
}) {
  const [users, setUsers] = useState(initialUsers);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pendingUserId, setPendingUserId] = useState<string | null>(null);
  const [orgId, setOrgId] = useState("");
  const [resetTarget, setResetTarget] = useState<AdminUser | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [resetPending, setResetPending] = useState(false);
  const superAdmin = role === "SUPER_ADMIN";

  const createEmployee = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPendingUserId("invite");
    try {
      const response = await fetch("/api/team", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          phone,
          ...(email.trim() ? { email: email.trim() } : {}),
          password,
          ...(superAdmin ? { orgId } : {}),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not create employee");
      const newUser = result.data;
      const createdUser: AdminUser = {
        id: newUser.id,
        name: newUser.name,
        email: newUser.email ?? null,
        phone: newUser.phone,
        role: newUser.role,
        orgId: newUser.orgId ?? null,
        organization: organizations.find((organization) => organization.id === newUser.orgId)?.name ?? "Current organization",
        createdAt: newUser.createdAt,
        status: "active",
        hasPassword: true,
        disabledAt: null,
      };
      setUsers((current) => [createdUser, ...current]);
      setName("");
      setPhone("");
      setEmail("");
      setPassword("");
      setOrgId("");
      toast.success("Employee account created. They can sign in immediately.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create employee");
    } finally {
      setPendingUserId(null);
    }
  };

  const handleResetPassword = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!resetTarget) return;
    setResetPending(true);
    try {
      const response = await fetch(`/api/admin/accounts/${resetTarget.id}/password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: resetPassword }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not set password");
      setUsers((current) =>
        current.map((item) =>
          item.id === resetTarget.id
            ? { ...item, status: result.data?.status ?? "active", hasPassword: true }
            : item
        )
      );
      toast.success(`Password updated for ${resetTarget.name || resetTarget.phone}`);
      setResetTarget(null);
      setResetPassword("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not set password");
    } finally {
      setResetPending(false);
    }
  };

  const setEmployeeDisabled = async (user: AdminUser, disabled: boolean) => {
    if (!superAdmin && user.role !== "ORG_USER") return;
    if (!disabled && !user.disabledAt) return;
    if (!window.confirm(`${disabled ? "Disable" : "Re-enable"} ${user.name || user.phone || "this account"}?`)) return;
    setPendingUserId(user.id);
    try {
      const response = await fetch(`/api/admin/accounts/${user.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ disabled }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not update account access");
      setUsers((current) =>
        current.map((item) =>
          item.id === user.id
            ? { ...item, disabledAt: result.data.disabledAt, status: result.data.status }
            : item
        )
      );
      toast.success(disabled ? "Account disabled" : "Account re-enabled");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update account access");
    } finally {
      setPendingUserId(null);
    }
  };

  const permanentlyDeleteAccount = async (user: AdminUser) => {
    if (!superAdmin || !user.disabledAt || user.role === "SUPER_ADMIN") return;
    const confirmation = window.prompt(
      `Permanently delete ${user.name || user.phone || "this account"}? Type DELETE to confirm. This cannot be undone.`
    );
    if (confirmation !== "DELETE") return;
    setPendingUserId(user.id);
    try {
      const response = await fetch(`/api/admin/accounts/${user.id}/status`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not permanently delete account");
      setUsers((current) => current.filter((item) => item.id !== user.id));
      toast.success("Account permanently deleted");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not permanently delete account");
    } finally {
      setPendingUserId(null);
    }
  };

  return (
    <div className="space-y-6">
      {(superAdmin ? organizations.length > 0 : true) && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Plus className="size-5 text-primary" />
              Add employee
            </CardTitle>
            <CardDescription>
              {superAdmin
                ? "Create an employee account with a phone number (or email) and initial password."
                : "Create an employee account for your organization with an initial password."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={createEmployee} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 sm:items-end">
              {superAdmin && (
                <div className="space-y-2 sm:col-span-2 lg:col-span-4">
                  <Label htmlFor="employee-org">Organization</Label>
                  <select
                    id="employee-org"
                    required
                    value={orgId}
                    onChange={(event) => setOrgId(event.target.value)}
                    className="h-10 w-full rounded-lg border bg-background px-3 text-sm"
                  >
                    <option value="">Choose an organization</option>
                    {organizations.map((organization) => (
                      <option key={organization.id} value={organization.id}>
                        {organization.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="employee-name">Full name</Label>
                <Input
                  id="employee-name"
                  minLength={2}
                  maxLength={100}
                  required
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="employee-phone">Mobile number</Label>
                <Input
                  id="employee-phone"
                  type="tel"
                  inputMode="tel"
                  placeholder="01XXXXXXXXX"
                  required
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="employee-email">Email (optional)</Label>
                <Input
                  id="employee-email"
                  type="email"
                  placeholder="employee@example.com"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="employee-password">Initial password</Label>
                <Input
                  id="employee-password"
                  type="password"
                  minLength={8}
                  maxLength={128}
                  placeholder="Min 8 characters"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
                <Button type="submit" disabled={pendingUserId !== null || (superAdmin && !orgId)}>
                  {pendingUserId === "invite" ? (
                    <Loader2 className="mr-2 size-4 animate-spin" />
                  ) : (
                    <Plus className="mr-2 size-4" />
                  )}
                  Create employee
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="size-5 text-primary" />
            Accounts
          </CardTitle>
          <CardDescription>
            {superAdmin
              ? "Accounts across active organizations. Reset passwords or manage access anytime."
              : "Employee accounts in your active organization."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Phone / Email</TableHead>
                {superAdmin && <TableHead>Organization</TableHead>}
                <TableHead>Role</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Added</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.length ? (
                users.map((user) => {
                  const statusMeta = statusLabels[user.status] ?? { label: user.status, className: "" };
                  const canManageUser = superAdmin ? user.role !== "SUPER_ADMIN" : user.role === "ORG_USER";
                  return (
                    <TableRow key={user.id}>
                      <TableCell className="font-medium">{user.name || "—"}</TableCell>
                      <TableCell>
                        <div className="text-sm">{user.phone || "—"}</div>
                        {user.email && <div className="text-xs text-muted-foreground">{user.email}</div>}
                      </TableCell>
                      {superAdmin && (
                        <TableCell>
                          <span className="inline-flex items-center gap-1.5">
                            <Building2 className="size-3.5 text-muted-foreground" />
                            {user.organization}
                          </span>
                        </TableCell>
                      )}
                      <TableCell>
                        {user.role === "SUPER_ADMIN" ? "Super Admin" : user.role === "ORG_ADMIN" ? "Org Admin" : "Employee"}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={statusMeta.className}>
                          {statusMeta.label}
                        </Badge>
                      </TableCell>
                      <TableCell>{format(new Date(user.createdAt), "MMM d, yyyy")}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          {canManageUser && (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={pendingUserId !== null}
                              onClick={() => {
                                setResetTarget(user);
                                setResetPassword("");
                              }}
                            >
                              <KeyRound className="mr-1.5 size-3.5" />
                              {user.status === "password_needed" ? "Set password" : "Reset password"}
                            </Button>
                          )}
                          {canManageUser && (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={pendingUserId !== null}
                              onClick={() => void setEmployeeDisabled(user, !user.disabledAt)}
                            >
                              {pendingUserId === user.id ? (
                                <Loader2 className="size-4 animate-spin" />
                              ) : user.disabledAt ? (
                                "Re-enable"
                              ) : (
                                "Disable"
                              )}
                            </Button>
                          )}
                          {superAdmin && user.role !== "SUPER_ADMIN" && user.disabledAt && (
                            <Button
                              variant="destructive"
                              size="sm"
                              disabled={pendingUserId !== null}
                              onClick={() => void permanentlyDeleteAccount(user)}
                            >
                              <Trash2 className="mr-1 size-4" />
                              Delete
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              ) : (
                <TableRow>
                  <TableCell colSpan={superAdmin ? 7 : 6} className="h-28 text-center text-muted-foreground">
                    No accounts found.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog
        open={Boolean(resetTarget)}
        onOpenChange={(open) => {
          if (!open && !resetPending) {
            setResetTarget(null);
            setResetPassword("");
          }
        }}
      >
        <DialogContent className="sm:max-w-[420px]">
          <form onSubmit={handleResetPassword}>
            <DialogHeader>
              <DialogTitle>
                {resetTarget?.status === "password_needed" ? "Set initial password" : "Reset password"}
              </DialogTitle>
              <DialogDescription>
                Enter a new password for {resetTarget?.name || resetTarget?.phone || "this user"}. Active sessions on other devices will be signed out.
              </DialogDescription>
            </DialogHeader>
            <div className="py-4 space-y-2">
              <Label htmlFor="admin-reset-password">New password</Label>
              <Input
                id="admin-reset-password"
                type="password"
                minLength={8}
                maxLength={128}
                placeholder="Min 8 characters"
                required
                value={resetPassword}
                onChange={(event) => setResetPassword(event.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setResetTarget(null)} disabled={resetPending}>
                Cancel
              </Button>
              <Button type="submit" disabled={resetPending || resetPassword.length < 8}>
                {resetPending && <Loader2 className="mr-2 size-4 animate-spin" />}
                Save password
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
