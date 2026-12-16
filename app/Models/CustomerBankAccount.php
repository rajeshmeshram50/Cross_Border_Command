<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;

class CustomerBankAccount extends Model
{
    use SoftDeletes;

    protected $fillable = [
        'customer_id', 'created_by',
        'bank_name', 'branch_name', 'account_holder_name', 'account_number',
        'ifsc_code', 'swift_code', 'bank_address',
        'proof_path', 'proof_name', 'status',
    ];

    public function customer(): BelongsTo
    {
        return $this->belongsTo(Customer::class);
    }
}
