<?php

namespace App\Http\Controllers\Api\CredVault\NormalVault;

use App\Http\Controllers\Api\CredVault\CredVaultController;
use App\Models\CredVault\Credential;
use Illuminate\Http\Request;

class NormalVaultController extends CredVaultController
{
    private const VAULT = 'normal';

    public function index(Request $request)
    {
        return $this->listCredentials($request, self::VAULT);
    }

    public function nextCredentialCode(Request $request)
    {
        return $this->nextCodeResponse($request, self::VAULT);
    }

    public function store(Request $request)
    {
        // The vault policy is read together with the permission check (one round trip).
        $u = $this->saveUser($request);

        return $this->persistCredential($request, $u, null, self::VAULT);
    }

    public function update(Request $request, int $id)
    {
        // The credential row and the health check's reads ride the permission round trip.
        $u = $this->saveUserFor($request, $id);
        [$c, $acc] = $this->findInVault($u, $id, self::VAULT, self::RANK_FULL,
            'Only the owner, a Vault Admin or someone with Full Access can edit this credential.');

        if (!in_array($acc[1], ['owner', 'admin', 'branch'], true)) {
            if ($request->has('scope') && $request->input('scope') !== $c->scope) $this->reject('Only the owner, a Vault Admin or the Branch Admin can change the vault.', null, 403);
            if ($request->has('department_id') && (int) $request->input('department_id') !== (int) $c->department_id) {
                $this->reject('Only the owner, a Vault Admin or the Branch Admin can change the team.', null, 403);
            }
        }

        return $this->persistCredential($request, $u, $c, self::VAULT);
    }

    public function destroy(Request $request, int $id)
    {
        return $this->binCredential($request, $id, self::VAULT);
    }
}
