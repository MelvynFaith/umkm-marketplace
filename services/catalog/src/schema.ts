export const typeDefs = /* GraphQL */ String.raw`enum ProductCategory { FOOD CLOTHING }

interface Product {
  id: ID!
  name: String!
  category: ProductCategory!
  price: Int!
  currency: String!
  onHand: Int!
  reserved: Int!
  available: Int!
  imageUrl: String
  shop: Shop!
}

type FoodProduct implements Product {
  id: ID!
  name: String!
  category: ProductCategory!
  price: Int!
  currency: String!
  onHand: Int!
  reserved: Int!
  available: Int!
  imageUrl: String
  shop: Shop!
  expiryDate: String!
}

type ClothingProduct implements Product {
  id: ID!
  name: String!
  category: ProductCategory!
  price: Int!
  currency: String!
  onHand: Int!
  reserved: Int!
  available: Int!
  imageUrl: String
  shop: Shop!
  size: String!
}

type Shop { id: ID! name: String! }
type PageInfo { hasNextPage: Boolean! endCursor: String }
type ProductConnection { nodes: [Product!]! pageInfo: PageInfo! }

input ProductFilter {
  category: ProductCategory
  shopId: ID
  minPrice: Int
  maxPrice: Int
}

input UpdateProductInput {
  id: ID!
  name: String
  price: Int
  onHand: Int
  expiryDate: String
  size: String
  imageUrl: String
}

input CreateShopInput { name: String! }
input UpdateMyShopInput { name: String! }

input CreateProductInput {
  shopId: ID!
  category: ProductCategory!
  name: String!
  price: Int!
  onHand: Int!
  expiryDate: String
  size: String
  imageUrl: String
}

input IssuePartnerKeyInput { shopId: ID! scope: String! expiresAt: String! }
type PartnerKeyCredential { id: ID! key: String! shopId: ID! scope: String! expiresAt: String! }

type Query {
  myShop: Shop
  myProducts(first: Int = 20, after: String): ProductConnection!
  products(filter: ProductFilter, first: Int = 20, after: String): ProductConnection!
  product(id: ID!): Product
  shop(id: ID!): Shop
}

type Mutation {
  createShop(input: CreateShopInput!): Shop!
  updateMyShop(input: UpdateMyShopInput!): Shop!
  createProduct(input: CreateProductInput!): Product!
  deleteProduct(id: ID!): Boolean!
  updateProduct(input: UpdateProductInput!): Product!
  issuePartnerKey(input: IssuePartnerKeyInput!): PartnerKeyCredential!
  rotatePartnerKey(id: ID!, expiresAt: String!): PartnerKeyCredential!
  revokePartnerKey(id: ID!): Boolean!
}
`;
