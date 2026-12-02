<?php

namespace App\Rules;

use App\Support\EmailGuard;
use Closure;
use Illuminate\Contracts\Validation\ValidationRule;

/**
 * Email must not already be used inside the record's uniqueness bucket — by
 * default the record's branch (see App\Support\EmailGuard). Pass the branch id
 * the record belongs to (null for an organisation-level record,
 * EmailGuard::NEW_BRANCH while the branch is being created).
 */
class UniqueSystemEmail implements ValidationRule
{
    public function __construct(
        private string $scope,
        private ?int $clientId = null,
        private ?string $ignoreTable = null,
        private ?int $ignoreId = null,
        private ?int $branchId = null,
    ) {}

    public function validate(string $attribute, mixed $value, Closure $fail): void
    {
        $ignore = ($this->ignoreTable && $this->ignoreId)
            ? ['table' => $this->ignoreTable, 'id' => $this->ignoreId]
            : [];

        $conflict = EmailGuard::conflict($this->scope, is_string($value) ? $value : null, $this->clientId, $ignore, $this->branchId);
        if ($conflict) $fail(EmailGuard::message($conflict));
    }
}
