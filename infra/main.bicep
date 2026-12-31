// Everything Choose Randomly needs: a static web app (site + API) and a table.

@description('Used to name the resources. Lowercase letters, digits and hyphens.')
@minLength(3)
@maxLength(24)
param appName string = 'choose-randomly'

@description('Static Web Apps is offered in a handful of regions. The site itself is served worldwide.')
@allowed(['centralus', 'eastus2', 'westus2', 'westeurope', 'eastasia'])
param location string = 'eastus2'

@description('Free is enough for this app. Standard adds an SLA and more custom domains.')
@allowed(['Free', 'Standard'])
param sku string = 'Free'

@secure()
@description('People must enter this to create a battle. Leave empty to let anyone create one.')
param hostPasscode string

var tags = { app: appName }

resource storage 'Microsoft.Storage/storageAccounts@2024-01-01' = {
  name: 'st${uniqueString(resourceGroup().id, appName)}'
  location: location
  tags: tags
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    allowBlobPublicAccess: false
    // The API that comes with Static Web Apps can't use a managed identity, so
    // it needs the account key. This account holds nothing else.
    allowSharedKeyAccess: true
  }

  resource tables 'tableServices' = {
    name: 'default'
    resource events 'tables' = { name: 'events' }
  }
}

resource site 'Microsoft.Web/staticSites@2024-04-01' = {
  name: appName
  location: location
  tags: tags
  sku: { name: sku, tier: sku }
  properties: {}

  resource settings 'config' = {
    name: 'appsettings'
    properties: {
      STORAGE_CONNECTION_STRING: 'DefaultEndpointsProtocol=https;AccountName=${storage.name};AccountKey=${storage.listKeys().keys[0].value};EndpointSuffix=${environment().suffixes.storage}'
      HOST_PASSCODE: hostPasscode
    }
  }
}

output siteName string = site.name
output siteUrl string = 'https://${site.properties.defaultHostname}'
output storageName string = storage.name
