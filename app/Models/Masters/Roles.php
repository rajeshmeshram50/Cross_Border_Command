<?php

namespace App\Models\Masters;

use App\Models\Branch;
use App\Models\Client;
use App\Models\User;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Facades\DB;

class Roles extends Model
{
    protected $table = 'master_roles';

    protected $fillable = [
        'client_id',
        'branch_id',
        'name',
        'code',
        'role_type',
        'department_id',
        'role_category',
        'description',
        'status',
        'created_by',
    ];

    protected static function booted(): void
    {
        static::creating(function (self $row) {
            if (empty($row->code)) {
                $row->code = static::nextCodeFor($row->client_id, $row->branch_id);
            }
        });
    }

    /**
     * What the NEXT role will be shown as: one past how many roles the branch
     * already holds. The grid numbers roles by their position within the branch
     * (MasterController::attachRoleCodes), so the form has to preview the same
     * number rather than one past the highest stored code.
     */
    public static function nextDisplayCodeFor($clientId, $branchId): string
    {
        $q = static::query();
        $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId);
        $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);

        return 'ROL-' . str_pad((string) ($q->count() + 1), 2, '0', STR_PAD_LEFT);
    }

    /**
     * Next code to STORE for one branch's own roles, so every branch starts at
     * ROL-01. Highest-stored-plus-one, so a delete cannot hand out a code the
     * branch already uses; what the grid shows is the position, derived on read.
     *
     * It used to be max(id) + 1 — the table's id sequence, shared by every
     * tenant and never reused after a delete, so a branch adding its first
     * role got whatever the sequence had reached (ROL-72 on a used database).
     */
    public static function nextCodeFor($clientId, $branchId): string
    {
        $q = static::query();
        $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId);
        $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);
        // Only locks when a transaction is open; outside one it releases at once.
        if (DB::transactionLevel() > 0) $q->lockForUpdate();

        $max = 0;
        foreach ($q->pluck('code') as $code) {
            if (preg_match('/^ROL-(\d+)$/i', (string) $code, $m)) {
                $max = max($max, (int) $m[1]);
            }
        }

        return 'ROL-' . str_pad((string) ($max + 1), 2, '0', STR_PAD_LEFT);
    }

    public function client(): BelongsTo
    {
        return $this->belongsTo(Client::class);
    }

    public function branch(): BelongsTo
    {
        return $this->belongsTo(Branch::class);
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    public function department(): BelongsTo
    {
        return $this->belongsTo(Departments::class, 'department_id');
    }
}
