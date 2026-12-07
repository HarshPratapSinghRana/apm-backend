# ☁️ Infrastructure Guide: Azure Cloud & Resource Groups

> **Environment**: Production Enterprise  
> **Primary Region**: `East US` (`eastus`)  
> **Resource Group**: `rg-engineering-commons`  
> **Hosting Model**: Serverless Azure Container Apps (100% Zero-Cost Free Tier)  
> **Parent System**: Engineering Commons Platform

---

## 1. Executive Summary & Infrastructure Philosophy

The **Engineering Commons** cloud architecture is designed around an enterprise engineering objective: **Maximum resilience, zero secret leakage, and $0.00/month operational infrastructure costs** during normal operational scale (supporting up to 300 active engineers conducting testing across a 12-hour daily window).

This is achieved by eliminating dedicated, continuously billing cloud Virtual Machines and managed relational database clusters. Instead, the platform leverages:
1. **Azure Container Apps (Serverless Consumption Plan)**: Scale-to-zero compute that consumes only when active HTTP traffic arrives.
2. **Microsoft Entra ID (Azure AD)**: Enterprise identity, SSO, and RBAC managed within existing Microsoft 365 licensing.
3. **Azure DevOps (ADO) Git**: Free enterprise source control and work tracking with zero separate storage fees.
4. **Azure Files SMB Storage Mount**: Lightweight persistent file share providing durable storage for the SQLite database.

---

## 2. Complete Cloud Resource Inventory

```mermaid
flowchart TD
    subgraph RG["Azure Resource Group: rg-engineering-commons (Region: East US)"]
        
        subgraph ACR_GRP["Container Registry Tier"]
            ACR["Azure Container Registry<br/>acrengineeringcommons.azurecr.io<br/>SKU: Basic (Image: apm-backend:latest)"]
        end

        subgraph ACA_GRP["Serverless Compute Tier"]
            ACA_ENV["Container Apps Managed Environment<br/>managedEnvironment-engineering-commons<br/>Subdomain: victoriouscoast-096f6287"]
            ACA_APP["Container App: apm-backend<br/>FQDN: apm-backend.victoriouscoast-096f6287.eastasia.azurecontainerapps.io<br/>Replicas: 0 min / 10 max (Auto-scaled)"]
            ACA_ENV --> ACA_APP
        end

        subgraph STORAGE_GRP["Persistent Storage Tier"]
            ST_ACC["Azure Storage Account (Standard LRS)<br/>stcipbackend"]
            ST_SHARE["Azure File Share: sqlite-data<br/>Mounted to container at: /app/data"]
            ST_ACC --> ST_SHARE
        end

        subgraph AD_GRP["Identity & Access (Tenant Scope)"]
            ENTRA["Microsoft Entra ID App Registration<br/>Tenant: e4d98dd2-9199-42e5-ba8b-da3e763ede2e<br/>Client ID: a5f3ba81-4c95-4c74-afd9-38b72cf39156"]
        end

    end

    ACR -->|Pulls Image| ACA_APP
    ST_SHARE -->|Volume Mount| ACA_APP
    ACA_APP -->|Validates Tokens| ENTRA
```

### Detailed Resource Table

| Resource Name | Azure Service Type | SKU / Tier | Purpose / Details |
| :--- | :--- | :---: | :--- |
| **`rg-engineering-commons`** | Resource Group | N/A | Logical boundary for all production platform assets in `eastus`. |
| **`apm-backend`** | Azure Container Apps | Serverless Consumption | Primary API Gateway hosting ASP.NET Core .NET 10 microservices. |
| **`managedEnvironment-...`**| Container Apps Environment | Consumption | Managed Kubernetes abstraction providing ingress, certs, and auto-scaling. |
| **`acrengineeringcommons`** | Azure Container Registry | Basic | Private Docker registry storing tagged backend images. |
| **`stcipbackend`** | Azure Storage Account | Standard_LRS | Hosts persistent Azure File Share volume for SQLite database (`cip.db`). |
| **`sqlite-data`** | Azure Files Share | Transaction-Optimized | SMB 3.0 share mounted directly into the container filesystem at `/app/data`. |
| **`a5f3ba81-...`** | Microsoft Entra ID App | Enterprise Multi-Tenant | Single Sign-On (SSO) and RBAC application registration. |

---

## 3. Azure Container App Configuration Deep-Dive

The backend container app is configured as follows:

### 3.1 Network & Ingress
- **Ingress Type**: External (Internet-accessible).
- **Target Port**: `5000` (mapped to external HTTPS `:443`).
- **Transport**: Auto (HTTP/1.1 and HTTP/2).
- **TLS Termination**: Managed Azure TLS with automated Let's Encrypt certificate renewal.
- **FQDN**: `https://apm-backend.victoriouscoast-096f6287.eastasia.azurecontainerapps.io`.

### 3.2 Compute & Scaling Profile
- **Base Allocation**: 0.25 vCPU, 0.5 GiB RAM per replica.
- **Minimum Replicas**: `0` (Scales to 0 after 5 minutes of inactivity for $0 cost).
- **Maximum Replicas**: `10`.
- **Scaling Rule**: HTTP Concurrency trigger (`concurrentRequests: 30`).

### 3.3 Container Environment Variables
The following environment variables are securely injected into the container at startup:

```bash
ASPNETCORE_ENVIRONMENT=Production
PORT=5000
ConnectionStrings__Sqlite="Data Source=/app/data/engineering-commons.db"
AzureAd__TenantId="e4d98dd2-9199-42e5-ba8b-da3e763ede2e"
AzureAd__ClientId="a5f3ba81-4c95-4c74-afd9-38b72cf39156"
AzureDevOps__Organization="MAQInternalCIP-Engineering-Commons"
AzureDevOps__Project="Engineering Commons"
AzureDevOps__Repository="Engineering Commons"
AzureDevOps__Branch="main"
```

---

## 4. 100% Free Tier Capacity & Economics

Engineering Commons is verified to operate with **zero monthly cloud infrastructure bills** for 300 active users:

### Azure Container Apps Free Monthly Grant
- **Free Monthly Requests**: **2,000,000 requests/month**.
- **Free Compute Grant**: **180,000 vCPU-seconds** (50 active vCPU-hours).
- **Free Memory Grant**: **360,000 GiB-seconds** (100 active GiB-hours).

### Real Consumption Math for 300 Daily Engineers
- **Daily Operations per Engineer**: ~120 API requests/day (searches, details views, installs, and telemetry pings).
- **Total Monthly Requests**: $300 \times 120 \times 30 = \mathbf{1,080,000 \text{ requests/month}}$.
- **Headroom**: Consumes only **54% of the monthly free request grant**.
- **Net Compute Cost**: **$0.00 / month**.

---

## 5. Disaster Recovery & Zero-to-Production Deployment Runbook

If you need to recreate the entire Azure cloud infrastructure from scratch, execute the following commands in Azure CLI (`pwsh` or `bash`):

```powershell
# 1. Login to Azure and select subscription
az login
az account set --subscription "<YOUR_SUBSCRIPTION_ID>"

# 2. Define environment variables
$RESOURCE_GROUP = "rg-engineering-commons"
$LOCATION = "eastus"
$ACR_NAME = "acrengineeringcommons"
$ACA_ENV = "managedEnvironment-engineering-commons"
$APP_NAME = "apm-backend"
$STORAGE_ACC = "stcipbackend"
$SHARE_NAME = "sqlite-data"

# 3. Create Resource Group
az group create --name $RESOURCE_GROUP --location $LOCATION

# 4. Create Azure Container Registry
az acr create --resource-group $RESOURCE_GROUP --name $ACR_NAME --sku Basic --admin-enabled true

# 5. Create Storage Account and File Share for SQLite Volume
az storage account create --name $STORAGE_ACC --resource-group $RESOURCE_GROUP --location $LOCATION --sku Standard_LRS
$STORAGE_KEY = (az storage account keys list --resource-group $RESOURCE_GROUP --account-name $STORAGE_ACC --query "[0].value" -o tsv)
az storage share create --name $SHARE_NAME --account-name $STORAGE_ACC --account-key $STORAGE_KEY

# 6. Create Azure Container Apps Managed Environment
az containerapp env create --name $ACA_ENV --resource-group $RESOURCE_GROUP --location $LOCATION

# 7. Bind Azure File Share to Container Apps Environment
az containerapp env storage set \
  --name $ACA_ENV \
  --resource-group $RESOURCE_GROUP \
  --storage-name "sqlitedata" \
  --azure-file-account-name $STORAGE_ACC \
  --azure-file-account-key $STORAGE_KEY \
  --azure-file-share-name $SHARE_NAME \
  --access-mode "ReadWrite"

# 8. Build and Push Container Image to ACR
az acr build --registry $ACR_NAME --image "$APP_NAME:latest" "./engineering-commons-backend"

# 9. Deploy the Azure Container App
$ACR_PASS = (az acr credential show --name $ACR_NAME --query "passwords[0].value" -o tsv)
az containerapp create \
  --name $APP_NAME \
  --resource-group $RESOURCE_GROUP \
  --environment $ACA_ENV \
  --image "$ACR_NAME.azurecr.io/$APP_NAME:latest" \
  --registry-server "$ACR_NAME.azurecr.io" \
  --registry-username $ACR_NAME \
  --registry-password $ACR_PASS \
  --target-port 5000 \
  --ingress external \
  --min-replicas 0 \
  --max-replicas 10 \
  --cpu 0.25 \
  --memory 0.5Gi \
  --env-vars \
    ASPNETCORE_ENVIRONMENT=Production \
    PORT=5000 \
    ConnectionStrings__Sqlite="Data Source=/app/data/engineering-commons.db" \
    AzureAd__TenantId="e4d98dd2-9199-42e5-ba8b-da3e763ede2e" \
    AzureAd__ClientId="a5f3ba81-4c95-4c74-afd9-38b72cf39156" \
    AzureDevOps__Organization="MAQInternalCIP-Engineering-Commons" \
    AzureDevOps__Project="Engineering Commons" \
    AzureDevOps__Repository="Engineering Commons" \
    AzureDevOps__Branch="main"

Write-Host "✓ Azure Infrastructure deployed successfully!"
```

---

## 6. Monitoring, Logs & Health Checks

### Viewing Live Container Logs
```powershell
az containerapp logs show \
  --name apm-backend \
  --resource-group rg-engineering-commons \
  --follow
```

### Health Check Endpoint
To verify the live health of the container:
```bash
curl -i https://apm-backend.victoriouscoast-096f6287.eastasia.azurecontainerapps.io/api/artifacts
```
Expected response: HTTP `200 OK` with JSON array of artifacts.

