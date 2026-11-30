-- 显式账号出口与加密续登秘密沿账号现有持久边界保存
alter table provider_accounts
    add column egress_mode text not null default 'inherit'
        check (egress_mode in ('inherit','direct','subscription_node','custom_proxy')),
    add column egress_generation bigint not null default 0
        check (egress_generation >= 0);

update provider_accounts a
   set egress_mode='subscription_node',
       egress_generation=greatest(
           coalesce((select generation from managed_routes r where r.account_id=a.id),0),
           coalesce((select route_generation from outbound_proxies p where p.id=a.outbound_proxy_id),0),
           1)
 where a.managed_egress_required;

alter table provider_accounts
    add constraint provider_accounts_explicit_egress_generation_check
        check (egress_mode='inherit' or egress_generation>0);

alter table managed_oauth_operations
    add column egress_mode text not null default 'subscription_node'
        check (egress_mode in ('inherit','direct','subscription_node','custom_proxy')),
    alter column node drop not null;
alter table managed_oauth_operations
    drop constraint managed_oauth_operations_expected_source_revision_check;
alter table managed_oauth_operations
    add constraint managed_oauth_operations_expected_source_revision_check
        check (expected_source_revision >= 0);

create table provider_account_login_credentials (
    account_id text primary key references provider_accounts(id) on delete cascade,
    encrypted_credentials bytea not null,
    updated_at timestamptz not null default now(),
    check (octet_length(encrypted_credentials) >= 34)
);
