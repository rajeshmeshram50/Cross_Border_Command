<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class LeadTaskManager extends Model
{
    protected $fillable = [
        'client_id', 'lead_id',
        'order_value', 'order_value_currency', 'buying_plan', 'buying_plan_option',
        'name', 'mobile_no', 'email',
        'attachment', 'attachment_original', 'attachment_size',
        'updated_by',
    ];

    protected $casts = [
        'buying_plan' => 'date:Y-m-d',
        'order_value' => 'decimal:2',
        'attachment_size' => 'integer',
    ];

    public function lead()
    {
        return $this->belongsTo(Lead::class);
    }
}
