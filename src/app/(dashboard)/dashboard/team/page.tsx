"use client";

import { useState, useEffect } from "react";
import { format } from "date-fns";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { KeyRound, Loader2, Plus, Trash2, Shield, User as UserIcon } from "lucide-react";
import { toast } from "sonner";

type TeamMember = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  role: string;
  hasPassword?: boolean;
  disabledAt?: string | null;
  createdAt: string;
};

export default function TeamPage() {
  const [users, setUsers] = useState<TeamMember[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [formData, setFormData] = useState({ name: "", phone: "", email: "", password: "" });

  const [resetTarget, setResetTarget] = useState<TeamMember | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [isResetting, setIsResetting] = useState(false);

  const [employeeToDelete, setEmployeeToDelete] = useState<TeamMember | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const fetchUsers = async () => {
    try {
      const res = await fetch("/api/team");
      if (!res.ok) throw new Error("Failed to fetch team members");
      const data = await res.json();
      setUsers(data.data || []);
    } catch (error) {
      console.error(error);
      toast.error("Could not load team members");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    fetch("/api/team", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error("Failed to fetch team members");
        return res.json();
      })
      .then((data) => {
        if (active) setUsers(data.data || []);
      })
      .catch((error: unknown) => {
        if (active && !(error instanceof DOMException && error.name === "AbortError")) {
          console.error(error);
          toast.error("Could not load team members");
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  const handleAddEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsAdding(true);
    try {
      const res = await fetch("/api/team", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: formData.name,
          phone: formData.phone,
          ...(formData.email.trim() ? { email: formData.email.trim() } : {}),
          password: formData.password,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to add employee");
      }

      toast.success("Employee account created successfully");
      setIsAddOpen(false);
      setFormData({ name: "", phone: "", email: "", password: "" });
      fetchUsers();
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "An error occurred");
    } finally {
      setIsAdding(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || isResetting) return;
    setIsResetting(true);
    try {
      const res = await fetch(`/api/admin/accounts/${resetTarget.id}/password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: resetPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Failed to reset password");
      }
      toast.success(`Password updated for ${resetTarget.name || resetTarget.phone}`);
      setUsers((prev) =>
        prev.map((user) => (user.id === resetTarget.id ? { ...user, hasPassword: true } : user))
      );
      setResetTarget(null);
      setResetPassword("");
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "An error occurred");
    } finally {
      setIsResetting(false);
    }
  };

  const handleDeleteEmployee = async () => {
    if (!employeeToDelete || isDeleting) return;

    setIsDeleting(true);
    try {
      const res = await fetch(`/api/team/${employeeToDelete.id}`, {
        method: "DELETE",
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Failed to delete employee");
      }

      toast.success(`${employeeToDelete.name || employeeToDelete.phone} was disabled`);
      setUsers((currentUsers) =>
        currentUsers.map((user) =>
          user.id === employeeToDelete.id ? { ...user, disabledAt: new Date().toISOString() } : user
        )
      );
      setEmployeeToDelete(null);
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "An error occurred");
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="flex flex-col gap-6 pb-10">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <Dialog open={isAddOpen} onOpenChange={setIsAddOpen}>
          <DialogTrigger
            render={
              <Button className="gap-2">
                <Plus className="size-4" />
                Add Employee
              </Button>
            }
          />
          <DialogContent className="sm:max-w-[425px]">
            <form onSubmit={handleAddEmployee}>
              <DialogHeader>
                <DialogTitle>Add New Employee</DialogTitle>
                <DialogDescription>
                  Create an employee account with a mobile number (or email) and initial password.
                </DialogDescription>
              </DialogHeader>
              <div className="grid gap-4 py-4">
                <div className="grid gap-2">
                  <Label htmlFor="name">Full Name</Label>
                  <Input
                    id="name"
                    placeholder="John Doe"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    required
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="phone">Mobile Number</Label>
                  <Input
                    id="phone"
                    type="tel"
                    inputMode="tel"
                    placeholder="01XXXXXXXXX"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    required
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="email">Email (optional)</Label>
                  <Input
                    id="email"
                    type="email"
                    placeholder="employee@example.com"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="password">Initial Password</Label>
                  <Input
                    id="password"
                    type="password"
                    minLength={8}
                    maxLength={128}
                    placeholder="Min 8 characters"
                    value={formData.password}
                    onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                    required
                  />
                </div>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setIsAddOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={isAdding}>
                  {isAdding ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  Create Account
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      <Card className="border-none shadow-sm rounded-2xl bg-white overflow-hidden">
        <Table>
          <TableHeader className="bg-muted/50">
            <TableRow className="hover:bg-transparent">
              <TableHead className="font-semibold text-foreground">Name</TableHead>
              <TableHead className="font-semibold text-foreground">Phone / Email</TableHead>
              <TableHead className="font-semibold text-foreground">Role</TableHead>
              <TableHead className="font-semibold text-foreground">Status</TableHead>
              <TableHead className="font-semibold text-foreground">Added On</TableHead>
              <TableHead className="text-right font-semibold text-foreground">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              Array.from({ length: 3 }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell><Skeleton className="h-4 w-[150px]" /></TableCell>
                  <TableCell><Skeleton className="h-4 w-[150px]" /></TableCell>
                  <TableCell><Skeleton className="h-5 w-[80px] rounded-full" /></TableCell>
                  <TableCell><Skeleton className="h-5 w-[90px] rounded-full" /></TableCell>
                  <TableCell><Skeleton className="h-4 w-[100px]" /></TableCell>
                  <TableCell><Skeleton className="h-8 w-8 ml-auto rounded-md" /></TableCell>
                </TableRow>
              ))
            ) : users.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center h-32 text-muted-foreground">
                  No team members found. Add an employee to get started.
                </TableCell>
              </TableRow>
            ) : (
              users.map((user) => (
                <TableRow key={user.id} className="hover:bg-muted/50 transition-colors">
                  <TableCell className="font-medium">
                    <div className="flex items-center gap-3">
                      <div className="size-8 rounded-full bg-primary/10 flex items-center justify-center text-primary font-bold text-xs">
                        {user.name?.[0]?.toUpperCase() || "?"}
                      </div>
                      {user.name || "N/A"}
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    <div>{user.phone || "Not set"}</div>
                    {user.email && <div className="text-xs">{user.email}</div>}
                  </TableCell>
                  <TableCell>
                    {user.role === "ORG_USER" ? (
                      <Badge variant="outline" className="bg-slate-50 text-slate-600 border-slate-200 gap-1.5 font-normal">
                        <UserIcon className="size-3" />
                        Employee
                      </Badge>
                    ) : (
                      <Badge className="bg-amber-100 text-amber-700 hover:bg-amber-100/80 border-none gap-1.5 font-normal">
                        <Shield className="size-3" />
                        Admin
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    {user.disabledAt ? (
                      <Badge variant="outline" className="border-slate-200 bg-slate-100 text-slate-600 font-normal">
                        Disabled
                      </Badge>
                    ) : user.hasPassword === false ? (
                      <Badge variant="outline" className="border-amber-200 bg-amber-50 text-amber-800 font-normal">
                        Password needed
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-700 font-normal">
                        Active
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {format(new Date(user.createdAt), "MMM dd, yyyy")}
                  </TableCell>
                  <TableCell className="text-right">
                    {user.role === "ORG_USER" && (
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-muted-foreground hover:text-foreground"
                          onClick={() => {
                            setResetTarget(user);
                            setResetPassword("");
                          }}
                          title="Set or Reset Password"
                        >
                          <KeyRound className="mr-1.5 size-3.5" />
                          {user.hasPassword === false ? "Set password" : "Reset"}
                        </Button>
                        {!user.disabledAt && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                            onClick={() => setEmployeeToDelete(user)}
                            aria-label={`Disable ${user.name || user.phone || "employee"}`}
                            title="Disable Employee"
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        )}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </Card>

      <Dialog
        open={!!resetTarget}
        onOpenChange={(open) => {
          if (!open && !isResetting) {
            setResetTarget(null);
            setResetPassword("");
          }
        }}
      >
        <DialogContent className="sm:max-w-[400px]">
          <form onSubmit={handleResetPassword}>
            <DialogHeader>
              <DialogTitle>
                {resetTarget?.hasPassword === false ? "Set initial password" : "Reset password"}
              </DialogTitle>
              <DialogDescription>
                Set a new password for {resetTarget?.name || resetTarget?.phone}.
              </DialogDescription>
            </DialogHeader>
            <div className="py-4 space-y-2">
              <Label htmlFor="team-reset-password">New password</Label>
              <Input
                id="team-reset-password"
                type="password"
                minLength={8}
                maxLength={128}
                placeholder="Min 8 characters"
                required
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setResetTarget(null)} disabled={isResetting}>
                Cancel
              </Button>
              <Button type="submit" disabled={isResetting || resetPassword.length < 8}>
                {isResetting && <Loader2 className="mr-2 size-4 animate-spin" />}
                Save password
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!employeeToDelete}
        onOpenChange={(open) => {
          if (!open && !isDeleting) setEmployeeToDelete(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Disable team member?</DialogTitle>
            <DialogDescription>
              {employeeToDelete
                ? `${employeeToDelete.name || employeeToDelete.phone} will lose access to this dashboard immediately.`
                : "This team member will lose access to this dashboard immediately."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setEmployeeToDelete(null)}
              disabled={isDeleting}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleDeleteEmployee}
              disabled={isDeleting || !employeeToDelete}
            >
              {isDeleting ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Trash2 className="mr-2 size-4" />}
              Disable member
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
